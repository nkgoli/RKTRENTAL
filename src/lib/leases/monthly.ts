import type { PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import {
  addMonths,
  centsToDecimal,
  monthKey,
  monthStart,
  rentDueDate,
  rentKey,
  rentRunsOn,
  startOfUtcDay,
  type Cents,
  type LedgerCharge,
  type RentSchedule,
} from '@/lib/ledger/core';
import { termLabel } from '@/lib/ledger/statement';
import { homeLeases, lockLedger, rentSchedule, toLedgerCharge } from '@/lib/ledger/store';
import { goesOn, hasStarted, pastEndDate } from './current';
import { recordLeaseEvents } from './events';
import { LeaseServiceError } from './service';

/** A month the rent of a lease can start again with after its end date. */
export type RentStart = {
  month: string;
  due: Date;
  /** What choosing it adds to the ledger today; nothing where it is the next month. */
  adds: { from: string; until: string; cents: Cents } | null;
};

/**
 * Where rent stopped with the end date, every month since, and the next one. Where it goes on, only
 * the months that nobody was charged for in between. Once another lease runs on the home, none.
 */
export function rentStarts(
  lease: RentSchedule,
  charges: Pick<LedgerCharge, 'description'>[],
  now: Date,
): RentStart[] {
  const { status, monthlyRentCents, monthlyFrom, nextStart, endDate, rentDueDay } = lease;
  if (status !== 'ACTIVE' || monthlyRentCents <= 0 || !pastEndDate(lease, now)) return [];
  if (nextStart && hasStarted({ startDate: nextStart }, now)) return [];
  const current = monthKey(now);
  const last = goesOn(lease)
    ? monthlyFrom && addMonths(monthKey(monthlyFrom), -1)
    : addMonths(current, 1);
  if (!last) return [];
  const going: RentSchedule = { ...lease, term: 'FIXED_THEN_MONTHLY', monthlyFrom: null };
  const charged = new Set(charges.map(({ description }) => description));
  const open: { month: string; due: Date }[] = [];
  for (let month = monthKey(endDate); month <= last; month = addMonths(month, 1)) {
    const due = rentDueDate(month, rentDueDay);
    if (due <= startOfUtcDay(endDate) || charged.has(rentKey(lease.id, month))) continue;
    if (rentRunsOn(going, due)) open.push({ month, due });
  }
  return open.map(({ month, due }) => {
    const added = open.filter((other) => other.month >= month && other.month <= current);
    return {
      month,
      due,
      adds: added.length
        ? { from: month, until: added.at(-1)!.month, cents: added.length * monthlyRentCents }
        : null,
    };
  });
}

const monthLabel = (from: string, until = from) => termLabel(monthStart(from), monthStart(until));

/**
 * Charges rent after the end date from a month on: a lease that stopped there is kept from month to
 * month, and one that goes on gets the months nobody was charged for.
 */
export async function chargeFrom(
  organizationId: string,
  leaseId: string,
  month: string,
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
    const schedule = rentSchedule(lease);
    const starts = rentStarts(schedule, lease.charges.map(toLedgerCharge), now);
    const chosen = starts.find((start) => start.month === month);
    // Somebody else was faster, or it is a day later by now.
    if (!chosen) throw new LeaseServiceError('This has changed. Reload the page.', 'month');
    const kept = !goesOn(lease);
    await tx.lease.updateMany({
      where: { id: leaseId, organizationId },
      data: { monthlyFrom: monthStart(month), ...(kept ? { term: 'FIXED_THEN_MONTHLY' } : {}) },
    });
    const { adds } = chosen;
    if (adds)
      await tx.charge.createMany({
        data: starts
          .filter((start) => start.month >= adds.from && start.month <= adds.until)
          .map((start) => ({
            organizationId,
            leaseId,
            kind: 'RENT' as const,
            amount: centsToDecimal(schedule.monthlyRentCents),
            dueDate: start.due,
            description: rentKey(leaseId, start.month),
          })),
      });
    await recordLeaseEvents(tx, organizationId, leaseId, [
      {
        kind: 'NOTE',
        actorName,
        message: kept
          ? `Kept month to month, rent from ${monthLabel(month)}`
          : `Rent added for ${monthLabel(month, adds?.until)}`,
      },
    ]);
  });
}
