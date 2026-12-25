import type { ExpenseCategoryValue } from '@/lib/expenses/core';
import { addMonths, type Cents } from '@/lib/ledger/core';
import { recordedIn, type Year } from './core';

/**
 * A yearly rate needs twelve months. As long as there are records of fewer, the rest of the year is
 * estimated from what is known today, and the rates say so.
 */

/** An amount for every month (YYYY-MM) that has one. */
export type ByMonth = Record<string, Cents>;
export type Costs = Partial<Record<ExpenseCategoryValue, ByMonth>>;

/** What is known of this month and the eleven after it. */
export type Ahead = {
  /** This month. */
  month: string;
  /** From the leases of today. */
  rent: ByMonth;
  /** Due on its loans. */
  loans: ByMonth;
  /** What a year costs, where that was entered with the property. */
  costs: Partial<Record<ExpenseCategoryValue, Cents>>;
};

export type Records = {
  /** The month of the first rent or cost. */
  first?: string;
  rent: ByMonth;
  /** Also those that are dated ahead. */
  costs: Costs;
  /** Paid on its loans. */
  loans?: ByMonth;
  /** Not needed where there are records of a year. */
  ahead?: Ahead;
};

type Amount = { month: string; cents: Cents };
export const byMonth = (rows: readonly Amount[]): ByMonth =>
  Object.fromEntries(rows.map(({ month, cents }) => [month, cents]));

/** One amount for a kind of cost in a month, as the database adds them up. */
export function byKind(rows: readonly (Amount & { category: ExpenseCategoryValue })[]): Costs {
  const costs: Costs = {};
  for (const { category, month, cents } of rows) (costs[category] ??= {})[month] = cents;
  return costs;
}

export const twelveFrom = (month: string): string[] =>
  Array.from({ length: 12 }, (_, index) => addMonths(month, index));

/** Whether there are records of fewer than twelve months, with this one. */
export const isNew = (first: string | undefined, month: string): boolean =>
  first === undefined || first > addMonths(month, -11);

const sumOf = (cents: readonly Cents[]) => cents.reduce((sum, amount) => sum + amount, 0);

/**
 * What a kind of cost comes to in a month from now on: its average so far, once it came in two months.
 * One bill for taxes or insurance is for a year, and nobody knows of the next repair.
 */
function goingOn(kind: ExpenseCategoryValue, amounts: ByMonth, over: string[], month: string) {
  const before = over.map((key) => amounts[key] ?? 0);
  const now = amounts[month] ?? 0;
  if (kind === 'REPAIRS' || [...before, now].filter(Boolean).length < 2) return 0;
  // This month counts among them as soon as it has its share.
  const spent = sumOf(before);
  return Math.max(spent / over.length, (spent + now) / (over.length + 1));
}

/**
 * The twelve months from the first record on, or from now. Those that are over count as recorded. This
 * one and those to come count with what is expected, or with what is recorded where that is more.
 */
function estimatedYear({ first, rent, costs, loans = {}, ahead }: Records & { ahead: Ahead }) {
  const { month } = ahead;
  const begun = first !== undefined && first <= month;
  if (!isNew(first, month) || (!begun && !sumOf(Object.values(ahead.rent)))) return null;
  const year = twelveFrom(begun ? first : month);
  const over = year.filter((key) => key < month);
  const total = (amounts: ByMonth, expected: (month: string) => Cents) =>
    sumOf(
      year.map((key) =>
        key < month ? (amounts[key] ?? 0) : Math.max(amounts[key] ?? 0, expected(key)),
      ),
    );
  const kinds = new Set([...Object.keys(costs), ...Object.keys(ahead.costs)]);
  const spent = ([...kinds] as ExpenseCategoryValue[]).map((kind) => {
    const amounts = costs[kind] ?? {};
    const monthly = goingOn(kind, amounts, over, month);
    return Math.max(ahead.costs[kind] ?? 0, Math.round(total(amounts, () => monthly)));
  });
  return {
    incomeCents: total(rent, (key) => ahead.rent[key] ?? 0),
    expensesCents: sumOf(spent),
    debtServiceCents: total(loans, (key) => ahead.loans[key] ?? 0),
  } satisfies Year;
}

/**
 * What the yearly rates are made of when these months (YYYY-MM) are looked at. Only all the records
 * that there are can be completed to a year: some of them say what those months were like.
 */
export function ratesOver(months: readonly string[], records: Records) {
  const { first, loans, ahead } = records;
  const all = months.at(-1) === ahead?.month && !(first && first < months[0]);
  return {
    ...recordedIn(months, first, loans),
    year: ahead && all ? estimatedYear({ ...records, ahead }) : null,
  };
}
