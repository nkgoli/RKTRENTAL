import type { Prisma, PrismaClient } from '@prisma/client';
import { dayBefore, startOfUtcDay } from '@/lib/ledger/core';
import {
  goOnTogether,
  hasStarted,
  lastDay,
  neverStarted,
  onLease,
  type ClosedLease,
  type LeasePeople,
} from './current';

/**
 * Somebody's stay in a home: a lease, and those that renewed it. They move in with its first lease and
 * out with its last, and their deposit stays from one to the next.
 */

export type StayLease = ClosedLease & LeasePeople & { id: string };

/** What a stay is read from. */
export const stayLease = {
  id: true,
  unitId: true,
  status: true,
  term: true,
  startDate: true,
  endDate: true,
  moveOutDate: true,
  tenants: onLease,
  formerTenants: onLease,
} as const satisfies Prisma.LeaseSelect;

/** They didn't leave in between, and at least one of them went on with it. */
const renews = (before: StayLease, after: StayLease) =>
  (!before.moveOutDate || startOfUtcDay(before.moveOutDate) >= dayBefore(after.startDate)) &&
  goOnTogether(before, after);

const isOn = ({ tenants }: Pick<StayLease, 'tenants'>, tenantId: string) =>
  tenants.some((tenant) => tenant.tenantId === tenantId);

/** The stays in one home, each with its leases, the oldest first. Leases that were called off are none. */
export function staysIn<T extends StayLease>(leases: readonly T[]): T[][] {
  const lived = leases
    .filter((lease) => lease.status !== 'DRAFT' && !neverStarted(lease))
    .sort((a, b) => a.startDate.getTime() - b.startDate.getTime());
  const stays: T[][] = [];
  for (const lease of lived) {
    const stay = stays.at(-1);
    if (stay && renews(stay.at(-1)!, lease)) stay.push(lease);
    else stays.push([lease]);
  }
  return stays;
}

/** The leases of the stay that one of them belongs to; none for a draft or one that was called off. */
export const stayWith = <T extends StayLease>(leases: readonly T[], leaseId: string): T[] =>
  staysIn(leases).find((stay) => stay.some(({ id }) => id === leaseId)) ?? [];

/** The lease they are leaving under, or will: a renewal only counts from its first day. */
export const lastOf = <T extends StayLease>(stay: readonly T[], now: Date): T | null =>
  stay.findLast((lease) => hasStarted(lease, now)) ?? stay.at(-1) ?? null;

/** Everybody who lived there is asked about what it was like at first, and the last ones about the end. */
export const isOnStay = (stay: readonly StayLease[], tenantId: string) =>
  stay.some((lease) => isOn(lease, tenantId));
export const isOnLast = (stay: readonly StayLease[], tenantId: string, now: Date) => {
  const last = lastOf(stay, now);
  return Boolean(last && isOn(last, tenantId));
};

/** They have moved out: every lease of the stay is over. */
export const isOver = (stay: readonly StayLease[]) =>
  stay.length > 0 && stay.every(({ status }) => status === 'ENDED' || status === 'TERMINATED');

/** The day they left, or the one they plan to; null while nobody knows. */
export function leavesOn(stay: readonly StayLease[], now: Date): Date | null {
  const last = lastOf(stay, now);
  if (!last) return null;
  return isOver(stay) ? lastDay(last) : (last.moveOutDate ?? null);
}

export async function loadStay(
  client: PrismaClient | Prisma.TransactionClient,
  organizationId: string,
  leaseId: string,
) {
  const leases = await client.lease.findMany({
    where: { organizationId, unit: { leases: { some: { id: leaseId, organizationId } } } },
    select: stayLease,
  });
  return stayWith(leases, leaseId);
}
