import { isOperating, type ExpenseCategoryValue } from '@/lib/expenses/core';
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
  returning?: Returning;
};

/** The costs that come back: what was entered of them, and what is still to come. */
export type Returning = { entered: Costs; due: Costs };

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

/** One amount for a kind of cost in a month. */
export function byKind(rows: readonly (Amount & { category: ExpenseCategoryValue })[]): Costs {
  const costs: Costs = {};
  for (const { category, month, cents } of rows) {
    const its = (costs[category] ??= {});
    its[month] = (its[month] ?? 0) + cents;
  }
  return costs;
}

/** The same one after the other, or a share of each. */
export const rowsOf = (costs: Costs = {}, share = 1) =>
  (Object.entries(costs) as [ExpenseCategoryValue, ByMonth][]).flatMap(([category, amounts]) =>
    Object.entries(amounts).map(([month, cents]) => ({ category, month, cents: cents * share })),
  );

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
  const { entered, due }: Returning = ahead.returning ?? { entered: {}, due: {} };
  const kinds = new Set([costs, ahead.costs, due].flatMap((known) => Object.keys(known)));
  const spent = ([...kinds] as ExpenseCategoryValue[]).filter(isOperating).map((kind) => {
    // When a cost comes back is known. Whatever else there is goes on as it did.
    const { [kind]: back = {} } = entered;
    const { [kind]: coming = {} } = due;
    const others = Object.fromEntries(
      Object.entries(costs[kind] ?? {}).map(([key, cents]) => [key, cents - (back[key] ?? 0)]),
    );
    const monthly = goingOn(kind, others, over, month);
    const known = sumOf(year.map((key) => (back[key] ?? 0) + (coming[key] ?? 0)));
    return Math.max(ahead.costs[kind] ?? 0, Math.round(total(others, () => monthly)) + known);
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
