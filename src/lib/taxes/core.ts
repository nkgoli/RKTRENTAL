import { EXPENSE_CATEGORY_LABELS, type ExpenseCategoryValue } from '@/lib/expenses/core';
import type { Cents } from '@/lib/ledger/core';
import { interestDue, paymentsDue } from '@/lib/mortgages/core';

/**
 * A year for the tax return: what Schedule E asks for, property by property. The form counts money in
 * the year in which it came in or went out, so these are the sums that Money shows. Only the interest
 * and the depreciation are worked out here.
 *
 * A year is "2026", a month "2026-12" and a day "2026-12-24".
 */

type ByYear<T> = Record<string, T>;
export type Part = { name: string; cents: Cents };

/** What is known of one property. */
export type TaxBooks = {
  id: string;
  name: string;
  address: string;
  /** The day it was archived, or given up before that. */
  archivedOn: string | null;
  rent: ByYear<Cents>;
  /** What came in besides the rent, by what it was for. */
  otherIncome: ByYear<Part[]>;
  costs: ByYear<Partial<Record<ExpenseCategoryValue, Cents>>>;
  /** What the other costs were for. */
  other: ByYear<Part[]>;
  /** By month. They are written off like the building. */
  improvements: Record<string, Cents>;
  loans: TaxLoan[];
  /** What it cost without the land. */
  buildingCents: Cents | null;
  /** The day from which it could be rented. */
  rentedSince: string | null;
};

export type TaxLoan = {
  id: string;
  lender: string | null;
  monthlyCents: Cents;
  firstPaymentOn: string | null;
  lastPaymentOn: string | null;
  amountCents: Cents | null;
  /** A year, in percent. */
  rate: number | null;
  /** What the lender reports. */
  interest: ByYear<Cents>;
};

export type Taxes = {
  today: string;
  /** The year of the first rent, other income or cost. */
  first: string;
  books: TaxBooks[];
};

export type Amount = {
  cents: Cents;
  /** It has interest in it that was worked out from the loan. */
  estimated: boolean;
  /** Something isn't known yet, so it isn't in it. */
  missing: boolean;
};
export type SheetLine = Amount & {
  /** Its number on the form. */
  line: number;
  name: string;
  parts: Part[];
};
export type Sheet = {
  /** What came in: the form has one line for the rent and whatever else there was. */
  received: SheetLine;
  /**
   * Those that have something in them, in the order of the form. The interest is among them wherever a
   * loan was paid, and the depreciation always is: both can be entered.
   */
  lines: SheetLine[];
  total: Amount;
  /** Less than nothing is a loss. */
  income: Amount;
};

export const RENT_LINE = 3;
export const INTEREST_LINE = 12;
export const DEPRECIATION_LINE = 18;
export const OTHER_LINE = 19;
export const TOTAL_LINE = 20;
export const INCOME_LINE = 21;
const RECEIVED = 'Rents received';

const LINES: Partial<Record<ExpenseCategoryValue, [line: number, name: string]>> = {
  ADVERTISING: [5, 'Advertising'],
  TRAVEL: [6, 'Auto and travel'],
  CLEANING: [7, 'Cleaning and maintenance'],
  COMMISSIONS: [8, 'Commissions'],
  INSURANCE: [9, 'Insurance'],
  LEGAL: [10, 'Legal and professional fees'],
  MANAGEMENT: [11, 'Management fees'],
  REPAIRS: [14, 'Repairs'],
  SUPPLIES: [15, 'Supplies'],
  TAXES: [16, 'Taxes'],
  UTILITIES: [17, 'Utilities'],
};

/** The line a cost belongs on. An improvement is written off over the years. */
export const lineOf = (category: ExpenseCategoryValue): number =>
  LINES[category]?.[0] ?? (category === 'IMPROVEMENTS' ? DEPRECIATION_LINE : OTHER_LINE);

const sumOf = (list: readonly { cents: Cents }[]) =>
  list.reduce((sum, { cents }) => sum + cents, 0);
const together = (amounts: readonly Amount[]): Amount => ({
  cents: sumOf(amounts),
  estimated: amounts.some(({ estimated }) => estimated),
  missing: amounts.some(({ missing }) => missing),
});
/** The form is filled in with whole dollars, and it adds those up. */
const whole = <T extends { cents: Cents }>(amount: T): T => ({
  ...amount,
  cents: Math.round(amount.cents / 100) * 100 || 0,
});

/** One amount for each name, the largest first. */
const byName = (parts: readonly Part[]): Part[] =>
  [...Map.groupBy(parts, ({ name }) => name)]
    .map(([name, same]) => ({ name, cents: sumOf(same) }))
    .sort((a, b) => b.cents - a.cents);

/** The later or the earlier of two days or months, where the second may not be known. */
const later = (a: string, b: string | null | undefined) => (b && b > a ? b : a);
const earlier = (a: string, b: string | null | undefined) => (b && b < a ? b : a);
const dayAfter = (day: string) => new Date(Date.parse(day) + 86_400_000);

/**
 * The interest paid on a loan in a year, or null where nothing was due. What the lender reports counts.
 * Until then it is worked out from the payments since the home was up for rent.
 */
export function interestOf(
  { rentedSince, archivedOn }: Pick<TaxBooks, 'rentedSince' | 'archivedOn'>,
  loan: TaxLoan,
  year: string,
  today: string,
): Amount | null {
  const told = loan.interest[year];
  if (told !== undefined) return { cents: told, estimated: false, missing: false };
  const terms = {
    ...loan,
    firstPaymentOn: loan.firstPaymentOn ? new Date(loan.firstPaymentOn) : null,
    lastPaymentOn: loan.lastPaymentOn ? new Date(loan.lastPaymentOn) : null,
  };
  const from = new Date(later(`${year}-01-01`, rentedSince));
  const before = dayAfter(earlier(earlier(`${year}-12-31`, today), archivedOn));
  if (!paymentsDue([terms], from, before).length) return null;
  const cents = interestDue(terms, from, before);
  return { cents: cents ?? 0, estimated: Boolean(cents), missing: cents === null };
}

/** A home is written off evenly over 27½ years. */
const LIFE_MONTHS = 330;
const monthsFrom = (since: string, until: string) =>
  (Number(until.slice(0, 4)) - Number(since.slice(0, 4))) * 12 +
  Number(until.slice(5, 7)) -
  Number(since.slice(5, 7));

/**
 * How much of an amount has been written off at the end of a month. It begins in the middle of the
 * first month, and ends in the middle of the one in which the home was given up.
 */
function writtenOff(cents: Cents, since: string, until: string, gone: string | null): Cents {
  const months = gone && gone <= until ? monthsFrom(since, gone) : monthsFrom(since, until) + 0.5;
  return Math.round((cents * Math.min(LIFE_MONTHS, Math.max(0, months))) / LIFE_MONTHS);
}

/** What a year takes off the building, and off what was improved since. Null: nobody knows yet. */
export function depreciationOf(
  {
    buildingCents,
    rentedSince,
    archivedOn,
    improvements,
  }: Pick<TaxBooks, 'buildingCents' | 'rentedSince' | 'archivedOn' | 'improvements'>,
  year: string,
  today: string,
): { building: Cents | null; improvements: Cents } {
  const since = rentedSince?.slice(0, 7) ?? null;
  const gone = archivedOn?.slice(0, 7) ?? null;
  const until = earlier(`${year}-12`, today.slice(0, 7));
  const before = `${Number(year) - 1}-12`;
  const inYear = (cents: Cents, from: string) =>
    writtenOff(cents, from, until, gone) - writtenOff(cents, from, before, gone);
  return {
    building: buildingCents === null || !since ? null : inYear(buildingCents, since),
    improvements: Object.entries(improvements).reduce(
      (sum, [month, cents]) => sum + inYear(cents, later(month, since)),
      0,
    ),
  };
}

/** One property's year. */
export function sheetOf(book: TaxBooks, year: string, today: string): Sheet {
  const costs = book.costs[year] ?? {};
  const known = { estimated: false, missing: false };
  const of = (line: number, name: string, parts: Part[], marks = known): SheetLine => {
    const its = byName(parts)
      .map(whole)
      .filter(({ cents }) => cents);
    return { line, name, parts: its, ...marks, cents: sumOf(its) };
  };
  const interest = book.loans.flatMap((loan) => interestOf(book, loan, year, today) ?? []);
  const paid = together(interest);
  const { building, improvements } = depreciationOf(book, year, today);
  const received = of(RENT_LINE, RECEIVED, [
    { name: 'Rent', cents: book.rent[year] ?? 0 },
    ...(book.otherIncome[year] ?? []),
  ]);
  return summed(received, [
    ...(Object.keys(costs) as ExpenseCategoryValue[]).flatMap((category) => {
      const line = LINES[category];
      return line ? of(...line, [{ name: line[1], cents: costs[category]! }]) : [];
    }),
    ...(interest.length
      ? [of(INTEREST_LINE, 'Mortgage interest', [{ name: 'Interest', cents: paid.cents }], paid)]
      : []),
    of(
      DEPRECIATION_LINE,
      'Depreciation',
      [
        { name: 'Building', cents: building ?? 0 },
        { name: EXPENSE_CATEGORY_LABELS.IMPROVEMENTS, cents: improvements },
      ],
      { ...known, missing: building === null },
    ),
    of(OTHER_LINE, 'Other', [
      { name: EXPENSE_CATEGORY_LABELS.HOA, cents: costs.HOA ?? 0 },
      ...(book.other[year] ?? []),
    ]),
  ]);
}

function summed(received: SheetLine, all: SheetLine[]): Sheet {
  const lines = all
    .filter(({ line, cents }) => cents || line === INTEREST_LINE || line === DEPRECIATION_LINE)
    .sort((a, b) => a.line - b.line);
  const total = together(lines);
  return { received, lines, total, income: { ...total, cents: received.cents - total.cents } };
}

/** The same line of several properties. */
const joined = (line: number, name: string, same: readonly SheetLine[]): SheetLine => ({
  line,
  name,
  ...together(same),
  parts: byName(same.flatMap(({ parts }) => parts)),
});

/** Several properties together. */
export function addUp(sheets: readonly Sheet[]): Sheet {
  const lines = Map.groupBy(
    sheets.flatMap((sheet) => sheet.lines),
    ({ line }) => line,
  );
  return summed(
    joined(
      RENT_LINE,
      RECEIVED,
      sheets.map(({ received }) => received),
    ),
    [...lines].map(([line, same]) => joined(line, same[0].name, same)),
  );
}

export const lineIn = ({ lines }: Pick<Sheet, 'lines'>, line: number): SheetLine | undefined =>
  lines.find((its) => its.line === line);

/** Every property that belongs in a year: with something in it, or one that is rented out now. */
export function sheetsOf(
  { books, today }: Taxes,
  year: string,
): { book: TaxBooks; sheet: Sheet }[] {
  return books
    .map((book) => ({ book, sheet: sheetOf(book, year, today) }))
    .filter(
      ({ book, sheet }) =>
        (year === today.slice(0, 4) && !book.archivedOn) ||
        sheet.received.cents ||
        sheet.lines.some(({ line, cents }) => cents || line === INTEREST_LINE),
    );
}

/** What an address asks for. Until the end of April it is the year whose return is due. */
export function yearFrom(asked: string, { today, first }: Pick<Taxes, 'today' | 'first'>): string {
  const now = today.slice(0, 4);
  if (/^\d{4}$/.test(asked) && asked >= first && asked <= now) return asked;
  const last = String(Number(now) - 1);
  return today.slice(5, 7) <= '04' && first <= last ? last : now;
}

/** The year before or after another, as far as there are records. */
export function yearBeside(
  year: string,
  by: 1 | -1,
  { today, first }: Pick<Taxes, 'today' | 'first'>,
): string | null {
  const next = String(Number(year) + by);
  return next >= first && next <= today.slice(0, 4) ? next : null;
}
