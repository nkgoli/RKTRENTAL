import { runsThrough } from '@/lib/leases/current';
import { formatDate } from '@/lib/properties/format';
import {
  addMonths,
  baseRentOn,
  centsToDecimal,
  dayBefore,
  dayOf,
  extrasCents,
  extrasIn,
  extrasOn,
  extraTurns,
  firstDayIn,
  isLeaseRent,
  monthKey,
  rentChanges,
  rentFrom,
  rentMonthOn,
  rentOn,
  rentStartsOn,
  type Cents,
  type LeaseTerms,
  type LedgerCharge,
  type RentExtra,
  type RentPart,
  type RentSchedule,
  type StoredExtra,
  type WholeRent,
} from './core';
import { signedMoney } from './statement';
import { daysToChoose } from './steps';

/**
 * What is charged with the rent of some months, like parking, or taken off it: which months it can be
 * for, and what becomes of it on a lease and on those that renew it. How it counts is in `core.ts`. Pure
 * rules like those.
 */

type Lease = Pick<LeaseTerms, 'startDate' | 'rentDueDay' | 'steps'>;

/** The month of rent that a lease begins in. What counts from that one counts from the start. */
export const firstMonthOf = (lease: Lease): string =>
  monthKey(rentMonthOn(lease, lease.startDate).from);

/** The first and the last day of a month of rent. */
export const firstDayOf = (lease: Lease, month: string): Date =>
  month > firstMonthOf(lease) ? firstDayIn(lease, month) : lease.startDate;
const lastDayIn = (lease: Lease, month: string): Date =>
  dayBefore(firstDayIn(lease, addMonths(month, 1)));
/** The same for a lease that can end in that month. */
export function lastDayOf(lease: RentSchedule, month: string): Date {
  const day = lastDayIn(lease, month);
  const last = runsThrough(lease, lease.nextStart);
  return last && last < day && last >= firstDayOf(lease, month) ? last : day;
}
/** The first month that a lease charges rent for. The days before it can be free. */
export const firstCharged = (lease: RentSchedule): string =>
  monthKey(rentMonthOn(lease, rentStartsOn(lease)).from);

/** An extra the way a lease has it: null where it is over before the lease begins. */
export function keptOn(lease: Lease, extra: RentExtra): RentExtra | null {
  const first = firstMonthOf(lease);
  if (extra.until && extra.until < first) return null;
  return { ...extra, from: extra.from && extra.from > first ? extra.from : null };
}

/** Everything about one, to see whether it is still what somebody saw. */
export const extraStamp = ({ id, name, cents, from, until }: RentExtra): string =>
  JSON.stringify([id, name, cents, from, until]);

export const storedExtras = (extras: readonly RentExtra[]): StoredExtra[] | null =>
  extras.length
    ? extras.map(({ id, name, cents, from, until }) => ({
        ...{ id, name, from, until },
        amount: centsToDecimal(cents),
      }))
    : null;

/**
 * The extras of a lease with others in the place of one, or with a new one where `was` is null. Null
 * where this lease has something else for it than the one it is changed on: somebody decided that here.
 */
export function withParts(
  lease: Lease & Pick<LeaseTerms, 'extras'>,
  was: RentExtra | null,
  parts: readonly RentExtra[],
): RentExtra[] | null {
  const { extras } = lease;
  const own = (was && extras.find(({ id }) => id === was.id)) ?? null;
  const stamp = (extra: RentExtra | null) => {
    const kept = extra && keptOn(lease, extra);
    return kept && extraStamp(kept);
  };
  if (stamp(was) !== stamp(own)) return null;
  const now = parts.flatMap((part) => keptOn(lease, part) ?? []);
  return own ? extras.flatMap((one) => (one === own ? now : [one])) : [...extras, ...now];
}

/** What a lease goes on with from the one it renews, besides what it has of its own. */
export const goingOn = (
  lease: Lease & Pick<LeaseTerms, 'extras'>,
  before: readonly RentExtra[],
): RentExtra[] => {
  const own = new Set(lease.extras.map(({ id }) => id));
  const more = before.flatMap((extra) => (own.has(extra.id) ? [] : (keptOn(lease, extra) ?? [])));
  return [...more, ...lease.extras];
};

/** Since when a month comes to something else with other extras: null from the start, undefined never. */
export function changedSince(
  lease: Lease & Pick<LeaseTerms, 'extras'>,
  extras: readonly RentExtra[],
): Date | null | undefined {
  const first = firstMonthOf(lease);
  const turns = [...lease.extras, ...extras]
    .flatMap(({ from, until }) => [from, until && addMonths(until, 1)])
    .filter((month) => month !== null)
    .filter((month) => month > first)
    .sort();
  const sum = (some: readonly RentExtra[], month: string) =>
    extrasCents(extrasIn({ extras: some }, month));
  const since = [first, ...turns].find((month) => sum(lease.extras, month) !== sum(extras, month));
  if (since === undefined) return undefined;
  return since === first ? null : firstDayIn(lease, since);
}

const MOST = 100;
const NAME_LENGTH = 100;
const MAX_CENTS = 99_999_999_99;

const monthFrom = (value: unknown): string | null =>
  typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value) ? value : null;

/** Extras that a browser sends along with a lease. What makes no sense is left out. */
export function extrasFrom(raw: unknown): RentExtra[] {
  const out = new Map<string, RentExtra>();
  for (const one of Array.isArray(raw) ? raw.slice(0, MOST) : []) {
    const { id, name, cents, from, until } = (one ?? {}) as Record<string, unknown>;
    if (typeof id !== 'string' || !id || id.length > MOST || out.has(id)) continue;
    if (!Number.isInteger(cents) || !cents || Math.abs(cents as number) > MAX_CENTS) continue;
    const text = typeof name === 'string' ? name.trim().slice(0, NAME_LENGTH) : '';
    const months = { from: monthFrom(from), until: monthFrom(until) };
    if (text) out.set(id, { id, name: text, cents: cents as number, ...months });
  }
  return [...out.values()];
}

/** What is left of the rent in the months of one extra at the least, below zero where it is too much. */
export function leftWith(lease: Lease & WholeRent, id: string): Cents {
  const days = [
    lease.startDate,
    ...(lease.steps ?? []).map(({ from }) => from),
    ...extraTurns(lease),
  ].filter(
    (day) => day >= lease.startDate && extrasOn(lease, day).some((extra) => extra.id === id),
  );
  const left = days.map((day) => baseRentOn(lease, day) + extrasCents(extrasOn(lease, day)));
  return left.length ? Math.min(...left) : 0;
}

/** A month of rent, by its first and its last day (YYYY-MM-DD). */
export type ExtraMonth = { month: string; from: string; until: string };
export type ExtraMonths = {
  /** Those that the app charges, up to two years ahead. */
  months: ExtraMonth[];
  /** The one that the lease begins in. */
  first: string;
  /** The next that nobody was charged for. Null for the start. */
  usual: string | null;
  /** The first whole one, where a lease that hasn't begun doesn't start with it. */
  whole: string | null;
};

const MONTHS_AHEAD = 24;

/** The months that an extra can begin or end with. */
export function monthsToChoose(
  lease: RentSchedule,
  charges: LedgerCharge[],
  now: Date,
): ExtraMonths {
  const first = firstMonthOf(lease);
  const { days, usual } = daysToChoose(lease, charges, now, MONTHS_AHEAD);
  const monthOf = (day: Date) => monthKey(rentMonthOn(lease, day).from);
  const charged = firstCharged(lease);
  // The first one is there as well, unless it was over before the app charged anything.
  const isListed = !days.length || monthOf(days[0]) <= addMonths(first, 1);
  const months = [...new Set([...(isListed ? [first] : []), ...days.map(monthOf)])].filter(
    (month) => month >= charged,
  );
  const next = usual && [monthOf(usual), charged].sort()[1];
  const second = addMonths(first, 1);
  const isPart = lease.startDate > rentMonthOn(lease, lease.startDate).from;
  return {
    months: months.map((month) => ({
      month,
      from: dayOf(firstDayOf(lease, month)),
      until: dayOf(lastDayOf(lease, month)),
    })),
    first,
    usual: next && next > first ? next : null,
    whole: !usual && isPart && months.includes(second) ? second : null,
  };
}

/** A lease that isn't on the books, or isn't yet, to see what it charges. */
export const onPaper = (
  lease: Pick<
    LeaseTerms,
    | ('startDate' | 'endDate' | 'term' | 'monthlyRentCents' | 'rentDueDay' | 'extras')
    | ('prorateFirstMonth' | 'prorateLastMonth')
  >,
): RentSchedule => ({
  ...lease,
  ...{ id: '', status: 'ACTIVE', nextStart: null, steps: null, lateFeeCents: 0, graceDays: 0 },
});

/** The day whose rent a page shows: today, or the first or the last one of a lease that isn't running. */
function shownDay(lease: RentSchedule, now: Date): Date {
  const last = runsThrough(lease, lease.nextStart);
  const day = lease.startDate > now ? lease.startDate : now;
  return last && last < day ? last : day;
}

/** What a month costs with everything that comes with it, and for how long. */
export type Price = { cents: Cents; from: Date; until: Date | null };

/** What a month costs today with everything that comes with it, and what it costs next. */
export function wholeRent(lease: RentSchedule, now: Date): { cents: Cents; next: Price | null } {
  const today = shownDay(lease, now);
  const turns = [...rentChanges(lease, today).map(({ from }) => from), ...extraTurns(lease)]
    .filter((day) => day > today && rentFrom(lease, day))
    .sort((a, b) => a.getTime() - b.getTime());
  const cents = rentOn(lease, today);
  const next: Omit<Price, 'until'>[] = [];
  for (const from of turns) {
    const price = rentOn(lease, from);
    if (price !== (next.at(-1)?.cents ?? cents)) next.push({ cents: price, from });
  }
  const [first, second] = next;
  return {
    cents,
    next: first ? { ...first, until: second ? dayBefore(second.from) : null } : null,
  };
}

/** An extra with what a page says about it. */
export type ExtraView = RentExtra & {
  /** What it was when it was read. */
  was: string;
  /** Its first and its last day (YYYY-MM-DD). Null from the start, and until further notice. */
  starts: string | null;
  ends: string | null;
  state: 'now' | 'coming' | 'over';
  /**
   * Somebody was charged with it already, and it is for more than one month: what is changed about it
   * can count from a later one.
   */
  halfway: boolean;
};

/** What is charged with the rent, and then what is taken off it, each in the order it was added. */
export function extraViews(
  lease: RentSchedule,
  charges: readonly LedgerCharge[],
  now: Date,
): ExtraView[] {
  const first = firstMonthOf(lease);
  const month = monthKey(rentMonthOn(lease, shownDay(lease, now)).from);
  const last = runsThrough(lease, lease.nextStart);
  const lastMonth = last && monthKey(rentMonthOn(lease, last).from);
  const charged = new Set(
    charges
      .filter(isLeaseRent)
      .flatMap(({ dueDate }) => extrasOn(lease, dueDate))
      .map(({ id }) => id),
  );
  return [...lease.extras]
    .sort((a, b) => Number(a.cents < 0) - Number(b.cents < 0))
    .map((extra) => {
      const { from, until } = extra;
      const start = from && from > first ? from : first;
      const isOne = [until, lastMonth].some((month) => month && month <= start);
      return {
        ...extra,
        was: extraStamp(extra),
        starts: from && from > first ? dayOf(firstDayOf(lease, from)) : null,
        ends: until && dayOf(lastDayOf(lease, until)),
        state: until && until < month ? 'over' : from && from > month ? 'coming' : 'now',
        halfway: charged.has(extra.id) && !isOne,
      };
    });
}

/** What a page lists: what counts today, and then what will. */
export const listed = (extras: readonly ExtraView[]): ExtraView[] =>
  (['now', 'coming'] as const).flatMap((state) => extras.filter((extra) => extra.state === state));

/** "Parking $50.00", "Move-in special −$100.00" */
export const partText = ({ name, cents }: RentPart, money?: (cents: Cents) => string): string =>
  `${name ?? 'Rent'} ${signedMoney(cents, money)}`;

const dayText = (day: string) => formatDate(new Date(day));

/** "From Feb 1, 2027 until Mar 31, 2027", or as much of it as there is to say by now. */
export function whenText({
  state,
  starts,
  ends,
}: Pick<ExtraView, 'state' | 'starts' | 'ends'>): string {
  const from = starts && state !== 'now' ? `From ${dayText(starts)}` : '';
  if (!ends) return from;
  return from ? `${from} until ${dayText(ends)}` : `Until ${dayText(ends)}`;
}
