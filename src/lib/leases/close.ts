import type { Prisma } from '@prisma/client';
import { beginReturns } from '@/lib/deposits/store';
import { isSigned } from '@/lib/esign/types';
import { leaseTerms } from '@/lib/ledger/store';
import { dateInput } from './core';
import { hasEnded, hasStarted } from './current';
import { fitRent } from './rent';

type Closing = Parameters<typeof leaseTerms>[0] & { unitId: string; eSignStatus: string };

const utcDay = (date: Date) =>
  new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));

/**
 * The day they left, unless a manager says otherwise: the planned one once it has come, or the end
 * date where the lease stopped there. Null before its first day, when nobody can have left.
 */
export function leftOn(
  lease: Pick<Closing, 'startDate' | 'endDate' | 'term'> & { moveOutDate?: Date | null },
  now: Date,
): Date | null {
  if (!hasStarted(lease, now)) return null;
  const today = utcDay(now);
  const { startDate, moveOutDate } = lease;
  if (moveOutDate && moveOutDate >= startDate && moveOutDate <= today) return moveOutDate;
  return hasEnded(lease, now) ? lease.endDate : today;
}

/** The same as a date field takes it, with the first and the last day there is to choose. */
export type LeavingDates = { value: string; min: string; max: string };
export function leavingDates(lease: Parameters<typeof leftOn>[0], now: Date): LeavingDates | null {
  const left = leftOn(lease, now);
  return (
    left && { value: dateInput(left), min: dateInput(lease.startDate), max: dateInput(utcDay(now)) }
  );
}

/** Why they can't have left on that day, or null. */
export function leavingProblem(
  lease: Pick<Closing, 'startDate'>,
  left: Date,
  now: Date,
): string | null {
  if (left > utcDay(now)) return 'Choose today or an earlier day.';
  return left < lease.startDate ? 'This is before the lease started.' : null;
}

/**
 * Ends a lease and frees its home unless someone else still has a lease on it. The day they left is
 * recorded with it, whatever was planned before: today if nothing else is said, or the end date where
 * the lease stopped there. A signed lease keeps the dates that were signed, and none gets longer by it.
 * The leases it renewed are over by now as well: a renewal leaves them active, so they close with it.
 * Nobody moved out at the end of those. Before its first day nobody can move out either: the lease is
 * called off, however it was asked for.
 * Rent that was charged for after the day they left, and isn't paid, comes off with it, and their
 * deposit waits to go back.
 */
export async function closeLease(
  tx: Prisma.TransactionClient,
  organizationId: string,
  lease: Closing,
  status: 'ENDED' | 'TERMINATED',
  today: Date,
  left: Date = hasEnded(lease, today) ? lease.endDate : utcDay(today),
): Promise<void> {
  const began = hasStarted(lease, today);
  const last = began ? left : lease.startDate;
  const signed = isSigned(lease.eSignStatus) || lease.eSignStatus === 'PARTIALLY_SIGNED';
  // The home first and the ledger after it, as starting a lease does.
  await tx.$executeRaw`SELECT 1 FROM "Unit" WHERE "id" = ${lease.unitId} AND "organizationId" = ${organizationId} FOR UPDATE`;
  if (began)
    await fitRent(tx, organizationId, {
      ...leaseTerms(lease),
      status,
      moveOutDate: last,
      nextStart: null,
    });
  await tx.lease.updateMany({
    where: { id: lease.id, organizationId },
    data: {
      status: began ? status : 'TERMINATED',
      moveOutDate: last,
      ...(signed || last >= lease.endDate ? {} : { endDate: last }),
    },
  });
  if (began)
    await tx.lease.updateMany({
      where: {
        organizationId,
        unitId: lease.unitId,
        status: 'ACTIVE',
        startDate: { lt: lease.startDate },
      },
      data: { status: 'ENDED', moveOutDate: null },
    });
  await beginReturns(tx, organizationId, lease.unitId, lease.id, today);
  const remaining = await tx.lease.count({
    where: { organizationId, unitId: lease.unitId, status: 'ACTIVE' },
  });
  if (!remaining)
    await tx.unit.updateMany({
      where: { id: lease.unitId, organizationId },
      data: { status: 'VACANT' },
    });
}
