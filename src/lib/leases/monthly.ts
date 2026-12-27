import type { PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import {
  addMonths,
  chargeData,
  dayBefore,
  missingRent,
  monthKey,
  rentMonthOn,
  startOfUtcDay,
  type Cents,
  type LeaseTerms,
  type LedgerCharge,
  type NewCharge,
  type RentSchedule,
} from '@/lib/ledger/core';
import { missingFirstRent } from '@/lib/ledger/lease-setup';
import { isPartRent, termLabel } from '@/lib/ledger/statement';
import {
  firstRent,
  homeLeases,
  leaseTerms,
  lockLedger,
  rentSchedule,
  shareTenants,
  takenOver,
  toLedgerCharge,
} from '@/lib/ledger/store';
import { formatDate } from '@/lib/properties/format';
import { dateInput } from './core';
import { goesOn, hasStarted, leaseAfter, pastEndDate } from './current';
import { recordLeaseEvents } from './events';
import { LeaseServiceError } from './service';

/** Rent that can be charged from this one on. */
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

type HomeLease = Parameters<typeof rentSchedule>[0];

/** How far back a ledger goes. */
const MONTHS_BACK = 12;

/**
 * Rent of months gone by that nobody was charged for: a ledger begins with the first payment, or with
 * the month in which the lease was entered. This month is among them where it begins later than that.
 * The first days of a renewal can be on the lease before it.
 */
function earlierRent(lease: HomeLease, charges: LedgerCharge[], now: Date): NewCharge[] {
  const month = monthKey(now);
  const start = monthKey(lease.startDate);
  const first = [addMonths(month, -MONTHS_BACK), start].sort()[1];
  const waits = lease.chargedFrom && monthKey(lease.chargedFrom) > month;
  const last = waits ? month : addMonths(month, -1);
  if (lease.status !== 'ACTIVE' || first > last) return [];
  const { leases } = lease.unit;
  const own = leases.find(({ id }) => id === lease.id);
  const renewed = leases.filter(
    (other) => own && other.startDate < lease.startDate && shareTenants(own, other),
  );
  // Where the one before went on until this one charges rent, there is none in between.
  const before = renewed.find(
    (other) => leaseAfter({ ...other, unit: lease.unit })?.id === own?.id,
  );
  if (own && before && takenOver(before, own, firstRent(own)).nextStart > own.startDate) return [];
  const schedule = { ...rentSchedule(lease), chargedFrom: null };
  const days = first === start && !renewed.length ? missingFirstRent(schedule, charges) : null;
  return [...(days ? [days] : []), ...missingRent(schedule, charges, first, last)].sort(
    (a, b) => a.dueDate.getTime() - b.dueDate.getTime(),
  );
}

/** What there is to add by now of the rent from a day on. */
const addedFrom = (open: NewCharge[], due: Date, now: Date) =>
  open.filter(({ dueDate }) => dueDate >= due && monthKey(dueDate) <= monthKey(now));

const lastDayOf = ({ dueDate, coversThrough }: NewCharge, lease: LeaseTerms) =>
  coversThrough ?? rentMonthOn(lease, dueDate).until;

const startsOf = (open: NewCharge[], lease: LeaseTerms, now: Date) =>
  open.map((charge): RentStart => {
    const added = addedFrom(open, charge.dueDate, now);
    const last = added.at(-1);
    return {
      month: monthKey(charge.dueDate),
      due: charge.dueDate,
      until: isPartRent(charge) ? lastDayOf(charge, lease) : null,
      adds: last
        ? {
            last: last.dueDate,
            cents: added.reduce((sum, { amountCents }) => sum + amountCents, 0),
          }
        : null,
    };
  });

/** After its end date, where rent stopped or was left out. */
export const rentStarts = (lease: RentSchedule, charges: LedgerCharge[], now: Date) =>
  startsOf(openRent(lease, charges, now), lease, now);

/** Before the ledger begins. */
export const earlierStarts = (lease: HomeLease, charges: LedgerCharge[], now: Date) =>
  startsOf(earlierRent(lease, charges, now), leaseTerms(lease), now);

const monthLabel = ({ dueDate }: NewCharge) => termLabel(dueDate, dueDate);

/**
 * Charges rent from one of those days on. A lease that stopped with its end date is kept from month to
 * month by it. Any other one gets what nobody was charged for.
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
    const charges = lease.charges.map(toLedgerCharge);
    const isChosen = ({ dueDate }: NewCharge) => dateInput(dueDate) === from;
    const after = openRent(rentSchedule(lease), charges, now);
    const open = after.some(isChosen) ? after : earlierRent(lease, charges, now);
    const chosen = open.find(isChosen);
    // Somebody else was faster, or it is a day later by now.
    if (!chosen) throw new LeaseServiceError('This has changed. Reload the page.', 'month');
    const kept = open === after && !goesOn(lease);
    if (open === after)
      await tx.lease.updateMany({
        where: { id: leaseId, organizationId },
        data: { monthlyFrom: chosen.dueDate, ...(kept ? { term: 'FIXED_THEN_MONTHLY' } : {}) },
      });
    else if (lease.chargedFrom && chosen.dueDate < lease.chargedFrom)
      await tx.lease.updateMany({
        where: { id: leaseId, organizationId },
        data: { chargedFrom: chosen.dueDate },
      });
    const added = addedFrom(open, chosen.dueDate, now);
    if (added.length)
      await tx.charge.createMany({ data: added.map((rent) => chargeData(organizationId, rent)) });
    const [first, last] = [chosen, added.at(-1) ?? chosen];
    const starts = isPartRent(first) ? formatDate(first.dueDate) : monthLabel(first);
    const ends = isPartRent(last)
      ? formatDate(lastDayOf(last, leaseTerms(lease)))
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
