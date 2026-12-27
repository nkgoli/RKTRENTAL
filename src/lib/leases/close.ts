import type { Prisma } from '@prisma/client';
import { beginReturns } from '@/lib/deposits/store';
import { isSigned } from '@/lib/esign/types';
import { leaseTerms } from '@/lib/ledger/store';
import { formatDate } from '@/lib/properties/format';
import { dateInput } from './core';
import { hasEnded, hasStarted } from './current';
import { recordLeaseEvents } from './events';
import { fitRent } from './rent';

type Closing = Parameters<typeof leaseTerms>[0] & { unitId: string; eSignStatus: string };

/** What a lease said before it was ended, to put it back (`ended.ts`). Days are "2026-12-31". */
export type BeforeEnd = {
  status: 'ACTIVE' | 'DRAFT';
  endDate: string;
  moveOutDate: string | null;
  /** The leases it had renewed, which closed with it. */
  others: { id: string; moveOutDate: string | null }[];
  /** When it was ended. */
  at: string;
};

const dayText = (day?: Date | null) => day?.toISOString().slice(0, 10) ?? null;
export const beforeEnd = (
  {
    status,
    endDate,
    moveOutDate,
  }: Pick<Closing, 'endDate' | 'moveOutDate'> & {
    status: BeforeEnd['status'];
  },
  others: { id: string; moveOutDate: Date | null }[],
  now: Date,
): BeforeEnd => ({
  status,
  endDate: dayText(endDate)!,
  moveOutDate: dayText(moveOutDate),
  others: others.map((other) => ({ id: other.id, moveOutDate: dayText(other.moveOutDate) })),
  at: now.toISOString(),
});

/** Its signed copy says when it ends, and somebody has signed that. */
export const keepsDates = ({ eSignStatus }: { eSignStatus: string }) =>
  isSigned(eSignStatus) || eSignStatus === 'PARTIALLY_SIGNED';

export const utcDay = (date: Date) =>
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
 * deposit waits to go back. What the lease said before is kept, in case all of this was a mistake.
 */
export async function closeLease(
  tx: Prisma.TransactionClient,
  organizationId: string,
  lease: Closing,
  status: 'ENDED' | 'TERMINATED',
  today: Date,
  left: Date = hasEnded(lease, today) ? lease.endDate : utcDay(today),
  actorName?: string,
): Promise<void> {
  const began = hasStarted(lease, today);
  const last = began ? left : lease.startDate;
  // The home first and the ledger after it, as starting a lease does.
  await tx.$executeRaw`SELECT 1 FROM "Unit" WHERE "id" = ${lease.unitId} AND "organizationId" = ${organizationId} FOR UPDATE`;
  if (began)
    await fitRent(
      tx,
      organizationId,
      { ...leaseTerms(lease), status, moveOutDate: last, nextStart: null },
      { now: today },
    );
  const others = began
    ? await tx.lease.findMany({
        where: {
          organizationId,
          unitId: lease.unitId,
          status: 'ACTIVE',
          startDate: { lt: lease.startDate },
        },
        select: { id: true, moveOutDate: true },
      })
    : [];
  await tx.lease.updateMany({
    where: { id: lease.id, organizationId },
    data: {
      status: began ? status : 'TERMINATED',
      moveOutDate: last,
      ...(keepsDates(lease) || last >= lease.endDate ? {} : { endDate: last }),
      beforeEnd: beforeEnd({ ...lease, status: 'ACTIVE' }, others, today),
    },
  });
  if (others.length)
    await tx.lease.updateMany({
      where: { organizationId, id: { in: others.map(({ id }) => id) } },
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
  const day = formatDate(last);
  await recordLeaseEvents(tx, organizationId, lease.id, [
    {
      kind: 'NOTE',
      actorName,
      message: !began
        ? 'Lease called off before it began'
        : status === 'ENDED'
          ? `Moved out ${day}`
          : `Lease terminated, last day ${day}`,
    },
  ]);
}
