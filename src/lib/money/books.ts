import { isOperating } from '@/lib/expenses/core';
import type { RepeatingView } from '@/lib/expenses/view';
import type { RepeatingIncomeView } from '@/lib/income/view';
import { addMonths, type Cents } from '@/lib/ledger/core';
import type { MortgageView } from '@/lib/mortgages/view';
import type { EntryProperty } from '@/lib/properties/places';
import {
  computeReturns,
  portfolioReturns,
  type Purchase,
  type ReturnsMetrics,
} from '@/lib/returns/core';
import {
  ratesOver,
  rowsOf,
  twelveFrom,
  type Ahead,
  type ByKind,
  type ByMonth,
  type Costs,
  type OtherIncome,
} from '@/lib/returns/year';
import { worthOver } from '@/lib/worth/core';
import type { ValueRow } from '@/lib/worth/service';

/** What came in and went out for one property, for as long as there are records. */
export type Books = {
  id: string;
  name: string;
  homes: number;
  rent: ByMonth;
  /** What came in besides the rent. */
  otherIncome: OtherIncome;
  costs: Costs;
  /** Paid on its loans. */
  loans: ByMonth;
  purchase: Purchase;
  /** What somebody entered that it is worth, the earliest first. */
  values: ValueRow[];
  /** What is known of the next months, where there are records of less than a year. */
  ahead?: Ahead;
};

export type Money = {
  /** The month today is in. */
  month: string;
  /** The records begin with this month and end with this one: costs and income can be dated ahead. */
  first: string;
  last: string;
  books: Books[];
  /** What costs and other income can be for. */
  places: EntryProperty[];
  /** The costs and the other income that come back. */
  repeating: RepeatingView[];
  repeatingIncome: RepeatingIncomeView[];
  loans: MortgageView[];
};

/** A month (YYYY-MM) or a whole year (YYYY). */
export type Span = string;
export const isYear = (span: Span): boolean => span.length === 4;

export const monthsOf = (span: Span): string[] =>
  isYear(span) ? twelveFrom(`${span}-01`) : [span];

/** What an address asks for, if there are records of it; otherwise this month. */
export function spanFrom(asked: string, { month, first, last }: Money): Span {
  if (!/^\d{4}(-(0[1-9]|1[0-2]))?$/.test(asked)) return month;
  const known = isYear(asked)
    ? asked >= first.slice(0, 4) && asked <= last.slice(0, 4)
    : asked >= first && asked <= last;
  return known ? asked : month;
}

/** The month or the year before or after this one, as far as there are records. */
export function stepFrom(span: Span, by: 1 | -1, { first, last }: Money): Span | null {
  if (isYear(span)) {
    const year = String(Number(span) + by);
    return year >= first.slice(0, 4) && year <= last.slice(0, 4) ? year : null;
  }
  const month = addMonths(span, by);
  return month >= first && month <= last ? month : null;
}

/** The month to look at when somebody has looked at a year. */
export function monthIn(year: string, { month, first, last }: Money): string {
  if (month.startsWith(year)) return month;
  const end = `${year}-12`;
  return end > last ? last : end < first ? first : end;
}

/** The twelve months that a month is shown among: this month and the eleven before it, or as many before those. */
export function yearAround(span: Span, { month }: Money): string[] {
  if (isYear(span)) return monthsOf(span);
  const count = (key: string) => Number(key.slice(0, 4)) * 12 + Number(key.slice(5));
  const behind = Math.ceil((count(month) - count(span) - 11) / 12) * 12;
  return twelveFrom(addMonths(month, -11 - behind));
}

export type Sums = { rent: Cents; other: Cents; costs: Cents; loans: Cents; left: Cents };

const over = (months: readonly string[], amounts: ByMonth = {}) =>
  months.reduce((sum, month) => sum + (amounts[month] ?? 0), 0);

export function sumsOf(books: readonly Books[], months: readonly string[]): Sums {
  const sums = { rent: 0, other: 0, costs: 0, loans: 0 };
  for (const book of books) {
    sums.rent += over(months, book.rent);
    for (const kind of Object.values(book.otherIncome)) sums.other += over(months, kind);
    for (const kind of Object.values(book.costs)) sums.costs += over(months, kind);
    sums.loans += over(months, book.loans);
  }
  return { ...sums, left: sums.rent + sums.other - sums.costs - sums.loans };
}

export type KindSum<Kind extends string> = { kind: Kind; cents: Cents };

/** What the costs or the other income of some books come to by kind, the most first. */
export function kindsIn<Kind extends string>(
  all: readonly ByKind<Kind>[],
  months: readonly string[],
): KindSum<Kind>[] {
  const sums = new Map<Kind, Cents>();
  for (const { category, month, cents } of all.flatMap((kinds) => rowsOf(kinds)))
    if (months.includes(month)) sums.set(category, (sums.get(category) ?? 0) + cents);
  return [...sums]
    .map(([kind, cents]) => ({ kind, cents }))
    .filter(({ cents }) => cents !== 0)
    .sort((a, b) => b.cents - a.cents);
}

/** What it costs to run it, without improvements. */
const running = ({ costs }: Pick<Books, 'costs'>): ByMonth[] =>
  Object.entries(costs).flatMap(([kind, amounts]) => (isOperating(kind) ? [amounts] : []));

/**
 * The month of its first rent, other income or cost. What is done to a home before it is let doesn't
 * count.
 */
export const firstOf = (book: Pick<Books, 'rent' | 'otherIncome' | 'costs'>): string | undefined =>
  [book.rent, ...Object.values(book.otherIncome), ...running(book)]
    .flatMap((amounts) => Object.keys(amounts).filter((month) => amounts[month]))
    .sort()[0];

/** The last month that is shown, or this one: nothing is known of the months ahead. */
export function lastOf(span: Span, { month }: Pick<Money, 'month'>): string {
  const end = isYear(span) ? `${span}-12` : span;
  return end > month ? month : end;
}

/**
 * How well they do in a year: over the twelve months until the end of what is shown, or until now.
 * The rates are those of the returns for twelve months. Until now, they are estimated for a property
 * with records of fewer.
 */
export function returnsOf(books: readonly Books[], span: Span, money: Money): ReturnsMetrics {
  const months = twelveFrom(addMonths(lastOf(span, money), -11));
  const each = books.map((book) => {
    const { rent, other, costs } = sumsOf([book], months);
    const expensesCents = running(book).reduce((sum, amounts) => sum + over(months, amounts), 0);
    return computeReturns({
      incomeCents: rent + other,
      expensesCents,
      improvementsCents: costs - expensesCents,
      ...ratesOver(months, { ...book, first: firstOf(book) }),
      ...book.purchase,
      ...worthOver(book, months, money.month),
    });
  });
  return each.length === 1 ? each[0] : portfolioReturns(each);
}

export type Bar = { from: number; width: number };

/**
 * Where the bars stand, in percent of the room there is: rent and what else came in after it, then
 * costs and loans taken from their end, then what is left. When more went out than came in, they reach
 * over the start of the rent and what is missing stands before it.
 */
export function barsOf({ rent, other, costs, loans, left }: Sums): Record<keyof Sums, Bar> {
  const missing = Math.max(0, -left);
  const end = missing + rent + other;
  const room = Math.max(1, end);
  const bar = (from: Cents, width: Cents): Bar => ({
    from: (from / room) * 100,
    width: (width / room) * 100,
  });
  return {
    rent: bar(missing, rent),
    other: bar(missing + rent, other),
    costs: bar(end - costs, costs),
    loans: bar(end - costs - loans, loans),
    left: left < 0 ? bar(0, missing) : bar(0, left),
  };
}
