import { nextLeaseStart } from './core';

/**
 * A renewal is a lease of its own, and only a move-out or a termination ends a lease. So a home can
 * have two active leases, one after the other. These are the only rules for which one counts, and for
 * how long one that goes on from month to month does.
 */

/** What happens at the end date. Month to month has none: there it only closes the first month. */
export type LeaseTermName = 'FIXED' | 'FIXED_THEN_MONTHLY' | 'MONTHLY';
type Dates = { startDate: Date; endDate: Date };
type Term = Dates & { term: LeaseTermName };
type HomeLease = Pick<Dates, 'startDate'> & { id: string; unitId: string; status: string };

const DAY_MS = 86_400_000;
const dayOf = (date: Date) =>
  Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());

export const hasStarted = (lease: Pick<Dates, 'startDate'>, now: Date) =>
  dayOf(lease.startDate) <= dayOf(now);

/** Goes on from month to month after its end date, until they move out or another lease takes over. */
export const goesOn = ({ term }: Pick<Term, 'term'>) =>
  term === 'MONTHLY' || term === 'FIXED_THEN_MONTHLY';

/** Its end date has gone by. */
export const pastEndDate = (lease: Pick<Dates, 'endDate'>, now: Date) =>
  dayOf(lease.endDate) < dayOf(now);

/** Over from the day after its end date, unless it goes on. */
export const hasEnded = (lease: Pick<Term, 'endDate' | 'term'>, now: Date) =>
  !goesOn(lease) && pastEndDate(lease, now);

/** Its end date comes within so many days. Month to month has none to wait for. */
export const endsWithin = (lease: Pick<Term, 'endDate' | 'term'>, days: number, now: Date) =>
  lease.term !== 'MONTHLY' &&
  !pastEndDate(lease, now) &&
  dayOf(lease.endDate) <= dayOf(now) + days * DAY_MS;

/** Since when a lease goes from month to month, while it does: until the next on its home starts. */
export function monthlySince(lease: Term, now: Date, nextStart?: Date | null): Date | null {
  if (!goesOn(lease) || (nextStart && hasStarted({ startDate: nextStart }, now))) return null;
  if (lease.term === 'MONTHLY') return lease.startDate;
  return pastEndDate(lease, now) ? nextLeaseStart(lease.endDate) : null;
}

/** Somebody on a lease, with the day they moved in where that was after it began. */
type OnLease = { tenantId: string; joinedOn: Date | null };
/** Those who are on a lease now, and those who moved out of it while it went on for the others. */
export type LeasePeople = Pick<Dates, 'startDate'> & {
  tenants: readonly OnLease[];
  formerTenants: readonly OnLease[];
};
/** What is read of them to tell whether a lease goes on for the same people. */
export const onLease = { select: { tenantId: true, joinedOn: true } } as const;

/** The day somebody moved in, where others were there before them. */
export const joinedLater = (
  { joinedOn }: Pick<OnLease, 'joinedOn'>,
  { startDate }: Pick<Dates, 'startDate'>,
): Date | null => (joinedOn && joinedOn > startDate ? joinedOn : null);

/**
 * Whether the next lease of a home goes on for the people of the one before: somebody was on that until
 * its end, and on the next one from its start. Others can have come and gone since.
 */
export const goOnTogether = (before: Pick<LeasePeople, 'tenants'>, after: LeasePeople): boolean =>
  [...after.tenants, ...after.formerTenants].some(
    (person) =>
      !joinedLater(person, after) &&
      before.tenants.some(({ tenantId }) => tenantId === person.tenantId),
  );

/** What decides how long a lease runs, over or not. */
export type ClosedLease = Term & { status: string; moveOutDate?: Date | null };
const isClosed = ({ status }: Pick<ClosedLease, 'status'>) =>
  status === 'ENDED' || status === 'TERMINATED';

/**
 * Its last day. A signed lease keeps its dates, so leaving before its end date, or later where it went
 * on, is recorded beside them.
 */
export const lastDay = (lease: Omit<ClosedLease, 'startDate'>) =>
  lease.status !== 'ACTIVE' &&
  lease.moveOutDate &&
  (goesOn(lease) || lease.moveOutDate < lease.endDate)
    ? lease.moveOutDate
    : lease.endDate;

/**
 * The day a lease runs through, by what is known today; null while nothing ends it. One that goes on
 * from month to month ends with a move-out, a planned one too, or before the next lease on its home.
 */
export function runsThrough(lease: ClosedLease, nextStart: Date | null | undefined): Date | null {
  if (!goesOn(lease) || (isClosed(lease) && (lease.moveOutDate || !nextStart)))
    return lastDay(lease);
  const ends = [
    ...(lease.moveOutDate ? [lease.moveOutDate.getTime()] : []),
    ...(nextStart ? [nextStart.getTime() - DAY_MS] : []),
  ];
  return ends.length ? new Date(Math.max(lease.endDate.getTime(), Math.min(...ends))) : null;
}

/** The days rent is for: its term, and where it went on after that, from when it was charged again. */
export function rentPeriods(
  lease: ClosedLease & { monthlyFrom?: Date | null },
  nextStart?: Date | null,
): { from: Date; until: Date | null }[] {
  const last = lastDay(lease);
  const term = { from: lease.startDate, until: last < lease.endDate ? last : lease.endDate };
  const from = lease.monthlyFrom ?? nextLeaseStart(lease.endDate);
  const until = goesOn(lease) ? runsThrough(lease, nextStart) : lease.endDate;
  return until && until < from ? [term] : [term, { from, until }];
}

/**
 * Called off before its first day: nobody lived there under it. One that has ended on that very day
 * is different: somebody moved in and out again.
 */
export const neverStarted = (lease: ClosedLease) => {
  const [first, last] = [dayOf(lease.startDate), dayOf(lastDay(lease))];
  return isClosed(lease) && (last < first || (last === first && lease.status === 'TERMINATED'));
};

/** Over, and somebody lived there under it. */
export const isFormerLease = (lease: ClosedLease, now: Date) =>
  isClosed(lease) && !neverStarted(lease) && dayOf(lastDay(lease)) <= dayOf(now);

const newestFirst = <T extends Pick<Dates, 'startDate'>>(leases: readonly T[]) =>
  [...leases].sort((a, b) => b.startDate.getTime() - a.startDate.getTime());

/** Of several active leases, the one running today. The last to start on a home takes it over. */
export function runningLease<T extends Term & { unitId: string }>(
  active: readonly T[],
  now = new Date(),
): T | null {
  const started = newestFirst(active).filter((lease) => hasStarted(lease, now));
  return (
    started.find(
      (lease, index) =>
        !hasEnded(lease, now) &&
        !started.slice(0, index).some(({ unitId }) => unitId === lease.unitId),
    ) ?? null
  );
}

/** Of several active leases, the one running today, else the last to have started, else the next. */
export function currentLease<T extends Term & { unitId: string }>(
  active: readonly T[],
  now = new Date(),
): T | null {
  const newest = newestFirst(active);
  return (
    runningLease(active, now) ??
    newest.find((lease) => hasStarted(lease, now)) ??
    newest.at(-1) ??
    null
  );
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

/**
 * The next lease on its home, whatever has become of that one since: with its first day, nobody lives
 * there under this one any more. No lease can take over before the end date, so one from before it was
 * a mistake that has been put right.
 */
export const leaseAfter = <T extends ClosedLease>(lease: {
  endDate: Date;
  unit: { leases: readonly T[] };
}): T | null =>
  newestFirst(lease.unit.leases)
    .filter((other) => other.status !== 'DRAFT' && !neverStarted(other))
    .findLast(({ startDate }) => startDate > lease.endDate) ?? null;

export const nextStart = (lease: Parameters<typeof leaseAfter>[0]): Date | null =>
  leaseAfter(lease)?.startDate ?? null;

/** The same for each of many leases. */
export const nextStarts = (
  leases: readonly (ClosedLease & { id: string; unitId: string })[],
): Map<string, Date> =>
  new Map(
    byHome(leases).flatMap((home) =>
      home.flatMap((lease): [string, Date][] => {
        const start = nextStart({ endDate: lease.endDate, unit: { leases: home } });
        return start ? [[lease.id, start]] : [];
      }),
    ),
  );

export type LeaseSpan = {
  start: Date;
  end: Date;
  /** Since when it goes from month to month. The end date then says nothing. */
  monthly: Date | null;
};

/** The dates to show of a lease. One that is over, or that the next one took over, says how long it ran. */
export function spanOf(lease: ClosedLease, now: Date, next?: Date | null): LeaseSpan {
  const over = isClosed(lease) || Boolean(next && hasStarted({ startDate: next }, now));
  return {
    start: lease.startDate,
    end: (over && runsThrough(lease, next)) || lease.endDate,
    monthly:
      over || (lease.status === 'DRAFT' && lease.term !== 'MONTHLY')
        ? null
        : monthlySince(lease, now, next),
  };
}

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
  next: Pick<Dates, 'startDate'> | null | undefined,
  now = new Date(),
) =>
  lease.status === 'ENDED' ||
  lease.status === 'TERMINATED' ||
  (lease.status === 'ACTIVE' && Boolean(next && hasStarted(next, now)));

type OfHome = Pick<Dates, 'startDate'> & { status: string };
/** What is read of a home's leases to tell whether one of them has taken over from another. */
export const activeLeases = {
  where: { status: 'ACTIVE' },
  select: { status: true, startDate: true },
} as const;

/**
 * Whether the next lease of its home has taken over from a lease. That stays active until everybody has
 * moved out, and is over all the same: whoever isn't on the next one has left.
 */
export const isTakenOver = (
  lease: Pick<Dates, 'startDate'> & { unit: { leases: readonly OfHome[] } },
  now = new Date(),
): boolean =>
  lease.unit.leases.some(
    (other) =>
      other.status === 'ACTIVE' && other.startDate > lease.startDate && hasStarted(other, now),
  );

type OwnLease = Parameters<typeof isTakenOver>[0] & { unitId: string; status: string };
/** The homes that somebody has by their leases: one of those runs there today, or is still to begin. */
export const homesOf = (leases: readonly OwnLease[], now = new Date()): Set<string> =>
  new Set(
    leases.flatMap((lease) =>
      lease.status === 'ACTIVE' && !isTakenOver(lease, now) ? lease.unitId : [],
    ),
  );

/** What is read of a tenant to tell which homes they still have. */
export const rented = {
  where: { lease: { status: 'ACTIVE' } },
  select: {
    lease: {
      select: {
        ...{ id: true, unitId: true, status: true, startDate: true },
        unit: { select: { leases: activeLeases } },
      },
    },
  },
} as const;

/** Whether somebody still has a home. Whoever has moved out has nothing to do with it any more. */
export const rents = (
  { leases }: { leases: readonly { lease: OwnLease }[] },
  unitId: string,
  now = new Date(),
): boolean =>
  homesOf(
    leases.map(({ lease }) => lease),
    now,
  ).has(unitId);
