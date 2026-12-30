import { isOperating, type ExpenseCategoryValue } from '@/lib/expenses/core';
import { dueInMonths, type Rhythm } from '@/lib/expenses/repeating';
import type { IncomeCategoryValue } from '@/lib/income/core';
import { addMonths, type Cents } from '@/lib/ledger/core';
import { recordedIn, type Year } from './core';

/**
 * A yearly rate needs twelve months. As long as there are records of fewer, the rest of the year is
 * estimated from what is known today, and the rates say so.
 */

/** An amount for every month (YYYY-MM) that has one. */
export type ByMonth = Record<string, Cents>;
export type ByKind<Kind extends string> = Partial<Record<Kind, ByMonth>>;
export type Costs = ByKind<ExpenseCategoryValue>;
export type OtherIncome = ByKind<IncomeCategoryValue>;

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
  /** What else a year brings in, where that was entered with the property. */
  otherIncome?: Cents;
  returningIncome?: Returning<IncomeCategoryValue>;
};

/** The costs or other income that come back: what was entered of them, and what is still to come. */
export type Returning<Kind extends string = ExpenseCategoryValue> = {
  entered: ByKind<Kind>;
  due: ByKind<Kind>;
};

export type Records = {
  /** The month of the first rent, other income or cost. */
  first?: string;
  rent: ByMonth;
  /** What came in besides the rent, also when it is dated ahead. */
  otherIncome?: OtherIncome;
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

/** One amount for a kind of cost, or of other income, in a month. */
export function byKind<Kind extends string>(
  rows: readonly (Amount & { category: Kind })[],
): ByKind<Kind> {
  const kinds = new Map<Kind, ByMonth>();
  for (const { category, month, cents } of rows) {
    const its = kinds.get(category) ?? {};
    its[month] = (its[month] ?? 0) + cents;
    kinds.set(category, its);
  }
  return Object.fromEntries(kinds) as ByKind<Kind>;
}

/** The same one after the other, or a share of each. */
export const rowsOf = <Kind extends string>(kinds: ByKind<Kind> = {}, share = 1) =>
  (Object.entries(kinds) as [Kind, ByMonth][]).flatMap(([category, amounts]) =>
    Object.entries(amounts).map(([month, cents]) => ({ category, month, cents: cents * share })),
  );

/** Every kind that is in one of these. */
const kindsIn = <Kind extends string>(...all: (Partial<Record<Kind, unknown>> | undefined)[]) =>
  [...new Set(all.flatMap((kinds) => Object.keys(kinds ?? {})))] as Kind[];

export const twelveFrom = (month: string): string[] =>
  Array.from({ length: 12 }, (_, index) => addMonths(month, index));

/** Whether there are records of fewer than twelve months, with this one. */
export const isNew = (first: string | undefined, month: string): boolean =>
  first === undefined || first > addMonths(month, -11);

const sumOf = (cents: readonly Cents[]) => cents.reduce((sum, amount) => sum + amount, 0);

type Its = { propertyId: string; unitId: string | null };

/**
 * What each property has of the costs or the other income that comes back: `entered` lately, also of
 * those that have stopped, and due from this month on. `of` can tell the homes apart from what is for
 * all of a property.
 */
export function returningOf<Kind extends string>(
  entered: readonly (Its & Amount & { category: Kind })[],
  running: readonly (Its & Rhythm & { category: Kind; amountCents: Cents; nextOn: Date })[],
  month: string,
  of: (its: Its) => string = ({ propertyId }) => propertyId,
): Map<string, Returning<Kind>> {
  const enteredOf = Map.groupBy(entered, of);
  const dueOf = Map.groupBy(
    running.flatMap(({ propertyId, unitId, category, ...its }) =>
      Object.entries(dueInMonths(its, twelveFrom(month))).map(([key, cents]) => ({
        ...{ propertyId, unitId, category },
        ...{ month: key, cents },
      })),
    ),
    of,
  );
  return new Map(
    [...new Set([...enteredOf.keys(), ...dueOf.keys()])].map((key) => [
      key,
      { entered: byKind(enteredOf.get(key) ?? []), due: byKind(dueOf.get(key) ?? []) },
    ]),
  );
}

/**
 * What a kind of cost or income comes to in a month from now on: its average so far, once there was
 * some in two months. One bill for taxes or insurance is for a year.
 */
function goingOn(amounts: ByMonth, over: string[], month: string) {
  const before = over.map((key) => amounts[key] ?? 0);
  const now = amounts[month] ?? 0;
  if ([...before, now].filter(Boolean).length < 2) return 0;
  // This month counts among them as soon as it has its share.
  const sum = sumOf(before);
  return Math.max(sum / over.length, (sum + now) / (over.length + 1));
}

/**
 * The twelve months from the first record on, or from now. Those that are over count as recorded. This
 * one and those to come count with what is expected, or with what is recorded where that is more.
 */
function estimatedYear({
  first,
  rent,
  otherIncome = {},
  costs,
  loans = {},
  ahead,
}: Records & { ahead: Ahead }) {
  const { month, returning, returningIncome } = ahead;
  const begun = first !== undefined && first <= month;
  const toCome = [
    ...Object.values(ahead.rent),
    ...rowsOf(returningIncome?.due).map(({ cents }) => cents),
  ];
  if (!isNew(first, month) || (!begun && !sumOf(toCome))) return null;
  const year = twelveFrom(begun ? first : month);
  const over = year.filter((key) => key < month);
  const total = (amounts: ByMonth, expected: (month: string) => Cents) =>
    sumOf(
      year.map((key) =>
        key < month ? (amounts[key] ?? 0) : Math.max(amounts[key] ?? 0, expected(key)),
      ),
    );
  /** One kind of cost or income. When it comes back is known. Whatever else there is goes on as it did. */
  const inYear = <Kind extends string>(
    kind: Kind,
    recorded: ByKind<Kind>,
    back: Returning<Kind> = { entered: {}, due: {} },
    goesOn = true,
  ) => {
    const amounts: ByMonth = recorded[kind] ?? {};
    const entered: ByMonth = back.entered[kind] ?? {};
    const due: ByMonth = back.due[kind] ?? {};
    const others = Object.fromEntries(
      Object.entries(amounts).map(([key, cents]) => [key, cents - (entered[key] ?? 0)]),
    );
    const monthly = goesOn ? goingOn(others, over, month) : 0;
    const known = sumOf(year.map((key) => (entered[key] ?? 0) + (due[key] ?? 0)));
    return Math.round(total(others, () => monthly)) + known;
  };
  const spent = kindsIn(costs, ahead.costs, returning?.due)
    .filter(isOperating)
    .map((kind) => {
      // Nobody knows of the next repair.
      const known = inYear(kind, costs, returning, kind !== 'REPAIRS');
      return Math.max(ahead.costs[kind] ?? 0, known);
    });
  const earned = kindsIn(otherIncome, returningIncome?.due).map((kind) =>
    inYear(kind, otherIncome, returningIncome),
  );
  return {
    incomeCents:
      total(rent, (key) => ahead.rent[key] ?? 0) + Math.max(ahead.otherIncome ?? 0, sumOf(earned)),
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
