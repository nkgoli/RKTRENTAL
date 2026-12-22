/**
 * A renewal is a lease of its own, and only a move-out or a termination ends a lease. So a home can
 * have two active leases, one after the other. These are the only rules for which one counts.
 */
type Term = { startDate: Date; endDate: Date };
type HomeLease = Term & { id: string; unitId: string; status: string };

const dayOf = (date: Date) =>
  Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());

export const hasStarted = (lease: Pick<Term, 'startDate'>, now: Date) =>
  dayOf(lease.startDate) <= dayOf(now);

/** Over from the day after its last day. */
export const hasEnded = (lease: Pick<Term, 'endDate'>, now: Date) =>
  dayOf(lease.endDate) < dayOf(now);

/** Its last day. A signed lease keeps its dates, so leaving early is recorded beside them. */
export const lastDay = (lease: { status: string; endDate: Date; moveOutDate?: Date | null }) =>
  lease.status !== 'ACTIVE' && lease.moveOutDate && lease.moveOutDate < lease.endDate
    ? lease.moveOutDate
    : lease.endDate;

type ClosedLease = Term & { status: string; moveOutDate?: Date | null };
const isClosed = ({ status }: ClosedLease) => status === 'ENDED' || status === 'TERMINATED';

/**
 * Called off before its first day: nobody lived there under it. One that has ended on that very day
 * is different: somebody moved in and out again.
 */
export const neverStarted = (lease: ClosedLease) => {
  const [first, last] = [dayOf(lease.startDate), dayOf(lastDay(lease))];
  return isClosed(lease) && (last < first || (last === first && lease.status === 'TERMINATED'));
};

/** The first and the last day of somebody's leases, without those that were called off. */
export function stayOf(leases: readonly ClosedLease[]): { from: Date; until: Date } | null {
  const lived = leases.filter((lease) => lease.status !== 'DRAFT' && !neverStarted(lease));
  if (!lived.length) return null;
  return {
    from: new Date(Math.min(...lived.map(({ startDate }) => startDate.getTime()))),
    until: new Date(Math.max(...lived.map((lease) => lastDay(lease).getTime()))),
  };
}

/** Over, and somebody lived there under it. */
export const isFormerLease = (lease: ClosedLease, now: Date) =>
  isClosed(lease) && !neverStarted(lease) && dayOf(lastDay(lease)) <= dayOf(now);

/** Of several active leases, the one running today, else the last to have started, else the next. */
export function currentLease<T extends Term>(active: readonly T[], now = new Date()): T | null {
  const newest = [...active].sort((a, b) => b.startDate.getTime() - a.startDate.getTime());
  const started = newest.filter((lease) => hasStarted(lease, now));
  return started.find((lease) => !hasEnded(lease, now)) ?? started[0] ?? newest.at(-1) ?? null;
}

function byHome<T extends { unitId: string }>(leases: readonly T[]): T[][] {
  const homes = new Map<string, T[]>();
  for (const lease of leases) homes.set(lease.unitId, [...(homes.get(lease.unitId) ?? []), lease]);
  return [...homes.values()];
}

/** The one active lease per home that counts today. */
export const currentPerHome = <T extends Term & { unitId: string }>(
  active: readonly T[],
  now = new Date(),
): T[] => byHome(active).flatMap((home) => currentLease(home, now) ?? []);

/** For each active lease, the one that takes over its home: its renewal, or the next tenant's lease. */
export function nextLeases<T extends HomeLease>(leases: readonly T[]): Map<string, T> {
  const next = new Map<string, T>();
  const active = leases
    .filter((lease) => lease.status === 'ACTIVE')
    .sort((a, b) => a.startDate.getTime() - b.startDate.getTime());
  for (const home of byHome(active))
    for (const lease of home) {
      const after = home.find((other) => other.startDate > lease.startDate);
      if (after) next.set(lease.id, after);
    }
  return next;
}

/** Whether a lease is history: closed, or followed by one that has started. */
export const isPastLease = (
  lease: { status: string },
  next: Pick<Term, 'startDate'> | null | undefined,
  now = new Date(),
) =>
  lease.status === 'ENDED' ||
  lease.status === 'TERMINATED' ||
  (lease.status === 'ACTIVE' && Boolean(next && hasStarted(next, now)));
