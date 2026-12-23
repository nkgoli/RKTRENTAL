import type { PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import {
  addMonths,
  chargeData,
  dayBefore,
  missingRent,
  monthKey,
  rentMonth,
  startOfUtcDay,
  type Cents,
  type LedgerCharge,
  type NewCharge,
  type RentSchedule,
} from '@/lib/ledger/core';
import { isPartRent, termLabel } from '@/lib/ledger/statement';
import { homeLeases, lockLedger, rentSchedule, toLedgerCharge } from '@/lib/ledger/store';
import { formatDate } from '@/lib/properties/format';
import { dateInput } from './core';
import { goesOn, hasStarted, pastEndDate } from './current';
import { recordLeaseEvents } from './events';
import { LeaseServiceError } from './service';

/** Rent that a lease can start again with after its end date. */
export type RentStart = {
  month: string;
  due: Date;
  /** Its last day, where it is for the rest of a month that was charged only up to the end date. */
  until: Date | null;
  /** What choosing it adds to the ledger today, up to the last due day; nothing where it is the next month. */
  adds: { last: Date; cents: Cents } | null;
};

/**
 * Where rent stopped with the end date, all of it since, and the next month's. Where it goes on, only
 * what nobody was charged for in between. Once another lease runs on the home, none.
 */
function openRent(lease: RentSchedule, charges: LedgerCharge[], now: Date): NewCharge[] {
  const { monthlyFrom, nextStart } = lease;
  if (!pastEndDate(lease, now)) return [];
  if (nextStart && hasStarted({ startDate: nextStart }, now)) return [];
  const before = goesOn(lease) ? monthlyFrom && dayBefore(monthlyFrom) : null;
  if (goesOn(lease) && !before) return [];
  const last = before ? monthKey(before) : addMonths(monthKey(now), 1);
  const going: RentSchedule = { ...lease, term: 'FIXED_THEN_MONTHLY', monthlyFrom: null };
  return missingRent(going, charges, monthKey(lease.endDate), last).filter(
    ({ dueDate }) => dueDate > startOfUtcDay(lease.endDate) && (!before || dueDate <= before),
  );
}

/** What there is to add by now of the rent from a day on. */
const addedFrom = (open: NewCharge[], due: Date, now: Date) =>
  open.filter(({ dueDate }) => dueDate >= due && monthKey(dueDate) <= monthKey(now));

const lastDayOf = ({ dueDate, coversThrough }: NewCharge, dueDay?: number) =>
  coversThrough ?? rentMonth(dueDate, dueDay).until;

export function rentStarts(lease: RentSchedule, charges: LedgerCharge[], now: Date): RentStart[] {
  const open = openRent(lease, charges, now);
  return open.map((charge) => {
    const added = addedFrom(open, charge.dueDate, now);
    const last = added.at(-1);
    return {
      month: monthKey(charge.dueDate),
      due: charge.dueDate,
      until: isPartRent(charge) ? lastDayOf(charge, lease.rentDueDay) : null,
      adds: last
        ? {
            last: last.dueDate,
            cents: added.reduce((sum, { amountCents }) => sum + amountCents, 0),
          }
        : null,
    };
  });
}

const monthLabel = ({ dueDate }: NewCharge) => termLabel(dueDate, dueDate);

/**
 * Charges rent after the end date from one of its days on: a lease that stopped there is kept from
 * month to month, and one that goes on gets what nobody was charged for.
 */
export async function chargeFrom(
  organizationId: string,
  leaseId: string,
  from: string,
  actorName: string,
  { client = db, now = new Date() }: { client?: PrismaClient; now?: Date } = {},
): Promise<void> {
  await client.$transaction(async (tx) => {
    await lockLedger(tx, organizationId, leaseId);
    const lease = await tx.lease.findFirst({
      where: { id: leaseId, organizationId },
      include: { charges: { where: { kind: 'RENT' } }, unit: { select: { leases: homeLeases } } },
    });
    if (!lease) throw new LeaseServiceError('Lease not found.');
    const open = openRent(rentSchedule(lease), lease.charges.map(toLedgerCharge), now);
    const chosen = open.find(({ dueDate }) => dateInput(dueDate) === from);
    // Somebody else was faster, or it is a day later by now.
    if (!chosen) throw new LeaseServiceError('This has changed. Reload the page.', 'month');
    const kept = !goesOn(lease);
    await tx.lease.updateMany({
      where: { id: leaseId, organizationId },
      data: { monthlyFrom: chosen.dueDate, ...(kept ? { term: 'FIXED_THEN_MONTHLY' } : {}) },
    });
    const added = addedFrom(open, chosen.dueDate, now);
    if (added.length)
      await tx.charge.createMany({ data: added.map((rent) => chargeData(organizationId, rent)) });
    const [first, last] = [chosen, added.at(-1) ?? chosen];
    const starts = isPartRent(first) ? formatDate(first.dueDate) : monthLabel(first);
    const ends = isPartRent(last)
      ? formatDate(lastDayOf(last, lease.rentDueDay))
      : monthLabel(last);
    await recordLeaseEvents(tx, organizationId, leaseId, [
      {
        kind: 'NOTE',
        actorName,
        message: kept
          ? `Kept month to month, rent from ${starts}`
          : `Rent added for ${[...new Set([starts, ends])].join(' – ')}`,
      },
    ]);
  });
}
