import type { LeaseStatus } from '@prisma/client';
import {
  isTakenOver,
  joinedLater,
  neverStarted,
  nextStart,
  spanOf,
  type ClosedLease,
} from '@/lib/leases/current';

/**
 * The leases of a tenant as each is, or was, for them. Somebody can move in later than the others or
 * out before them, and a renewal can go on without them: their own days say when they lived there.
 */

type HomeLease = ClosedLease & { id: string; status: LeaseStatus };
type AnyLease = HomeLease & { unit: { leases: readonly ClosedLease[] } };
type Person<L> = { joinedOn: Date | null; addedAt: Date | null; lease: L };

export type OwnDays = {
  from: Date;
  /** Their last day, or the end date while it runs. */
  until: Date;
  /** The day they moved out, where the lease went on for the others. */
  leftOn: Date | null;
  /** What it is for them: over as soon as they have left, or another lease has taken over. */
  standing: LeaseStatus;
  /** It goes from month to month today, so its end date says nothing. */
  monthly: boolean;
  /** Since when it is theirs, where others had it before them: they can be on it before they move in. */
  since: Date | null;
};
export type OwnLease<L = AnyLease> = L & OwnDays;

const DAY_MS = 86_400_000;
const RANK: Record<LeaseStatus, number> = { ACTIVE: 0, DRAFT: 1, ENDED: 2, TERMINATED: 3 };

/** All of them, the one that counts first. */
export function ownLeases<L extends AnyLease>(
  tenant: {
    leases: readonly Person<L>[];
    formerLeases: readonly (Person<L> & { leftOn: Date })[];
  },
  now = new Date(),
): OwnLease<L>[] {
  // Whoever came back is on it again, and has never left for good.
  const here = new Set(tenant.leases.map(({ lease }) => lease.id));
  return [
    ...tenant.leases.map((person) => ({ ...person, leftOn: null })),
    ...tenant.formerLeases.filter(({ lease }) => !here.has(lease.id)),
  ]
    .map(({ lease, leftOn, addedAt, ...person }) => {
      const span = spanOf(lease, now, nextStart(lease));
      const later = joinedLater(person, lease);
      const isOver = leftOn || (lease.status === 'ACTIVE' && isTakenOver(lease, now));
      return {
        ...lease,
        from: later ?? lease.startDate,
        until: leftOn ?? span.end,
        leftOn,
        standing: isOver ? ('ENDED' as const) : lease.status,
        monthly: !leftOn && Boolean(span.monthly),
        since: later && addedAt && addedAt < later ? addedAt : later,
      };
    })
    .sort((a, b) => RANK[a.standing] - RANK[b.standing] || b.until.getTime() - a.until.getTime());
}

/** Whether something happened on a lease while it was theirs. */
export const whileOn = ({ since, leftOn }: Pick<OwnDays, 'since' | 'leftOn'>, at: Date): boolean =>
  (!since || at >= since) && (!leftOn || at.getTime() < leftOn.getTime() + DAY_MS);

const lived = <L extends HomeLease>(leases: readonly OwnLease<L>[]) =>
  leases.filter((lease) => lease.standing !== 'DRAFT' && !neverStarted(lease));

/** The first and the last day of somebody's leases, without those that were called off. */
export function stayOf(leases: readonly OwnLease<HomeLease>[]): { from: Date; until: Date } | null {
  const own = lived(leases);
  if (!own.length) return null;
  return {
    from: new Date(Math.min(...own.map(({ from }) => from.getTime()))),
    until: new Date(Math.max(...own.map(({ until }) => until.getTime()))),
  };
}

/** Where they lived last, once they have moved out. */
export const lastHome = <L extends HomeLease>(
  leases: readonly OwnLease<L>[],
  now = new Date(),
): OwnLease<L> | undefined =>
  lived(leases)
    .filter(({ standing, until }) => standing !== 'ACTIVE' && until <= now)
    .toSorted((a, b) => b.until.getTime() - a.until.getTime())[0];
