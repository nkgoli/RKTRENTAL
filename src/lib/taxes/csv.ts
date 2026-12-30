import { EXPENSE_CATEGORY_LABELS, type ExpenseCategoryValue } from '@/lib/expenses/core';
import { INCOME_CATEGORY_LABELS, type IncomeCategoryValue } from '@/lib/income/core';
import { centsToDecimal, type Cents } from '@/lib/ledger/core';
import { cell } from '@/lib/returns/csv';
import {
  addUp,
  INCOME_LINE,
  lineIn,
  lineOf,
  OTHER_LINE,
  sheetsOf,
  TOTAL_LINE,
  type Amount,
  type Sheet,
  type SheetLine,
  type Taxes,
} from './core';

/** A spreadsheet reads it as UTF-8 only when this comes first. */
const UTF8 = '\ufeff';
const file = (rows: (string | number)[][]) =>
  UTF8 +
  rows
    .map(
      (row) =>
        row.map((value) => cell(String(value), typeof value === 'string')).join(',') + '\r\n',
    )
    .join('');
/** The form has no cents. */
const dollars = (cents: Cents) => cents / 100;

/** A row for each line of the form, with a column for each property. */
export function summaryCsv(taxes: Taxes, year: string, notes: readonly string[] = []): string {
  const all = sheetsOf(taxes, year);
  const names = all.map(({ book }) => book.name);
  const sum = addUp(all.map(({ sheet }) => sheet));
  const row = (line: number | '', name: string, of: (sheet: Sheet) => number | '', note = '') => [
    line,
    name,
    ...all.map(({ sheet }) => of(sheet)),
    of(sum),
    note,
  ];
  const known = (amount?: Amount) =>
    amount?.missing && !amount.cents ? '' : dollars(amount?.cents ?? 0);
  /** A line, and what it consists of. */
  const withParts = (
    { line, name, parts }: SheetLine,
    of: (sheet: Sheet) => SheetLine | undefined,
    note?: string,
  ) => [
    row(line, name, (sheet) => known(of(sheet)), note),
    ...(parts.length > 1 || line === OTHER_LINE ? parts : []).map((part) =>
      row('', part.name, (sheet) => {
        const its = of(sheet)?.parts.find(({ name }) => name === part.name);
        return dollars(its?.cents ?? 0);
      }),
    ),
  ];
  const which = (line: number, mark: 'estimated' | 'missing') =>
    names.filter((_, index) => lineIn(all[index].sheet, line)?.[mark]).join(', ');
  const until = year === taxes.today.slice(0, 4) ? `, until ${taxes.today}` : '';
  return file([
    ['Line', `Schedule E ${year}${until}`, ...names, 'All homes', 'Note'],
    ['1a', 'Address', ...all.map(({ book }) => book.address), '', ''],
    ...withParts(sum.received, ({ received }) => received),
    ...sum.lines.flatMap((its) => {
      const { line } = its;
      const [estimated, missing] = [which(line, 'estimated'), which(line, 'missing')];
      const note = [
        estimated && `Estimated: ${estimated}`,
        missing && `Not entered: ${missing}`,
      ].filter(Boolean);
      return withParts(its, (sheet) => lineIn(sheet, line), note.join('. '));
    }),
    row(TOTAL_LINE, 'Total expenses', ({ total }) => dollars(total.cents)),
    row(INCOME_LINE, 'Income or loss', ({ income }) => dollars(income.cents)),
    ...notes.map((note) => ['', note]),
  ]);
}

export type IncomeRow = {
  day: string;
  property: string;
  /** The number of its home, where that is one of several. */
  home: string | null;
  category: IncomeCategoryValue;
  cents: Cents;
  payer: string | null;
  description: string | null;
};

/** What came in besides the rent. */
export const incomeCsv = (income: readonly IncomeRow[]): string =>
  file([
    ['Date', 'Property', 'Home', 'Category', 'Amount', 'Paid by', 'Description'],
    ...income.map(({ day, property, home, category, cents, payer, description }) => [
      day,
      property,
      home ?? '',
      INCOME_CATEGORY_LABELS[category],
      centsToDecimal(cents),
      payer ?? '',
      description ?? '',
    ]),
  ]);

export type CostRow = {
  day: string;
  property: string;
  /** The number of its home, where that is one of several. */
  home: string | null;
  category: ExpenseCategoryValue;
  cents: Cents;
  vendor: string | null;
  description: string | null;
  receipts: string[];
};

/** Every cost of the year, with the line it is on. */
export const costsCsv = (costs: readonly CostRow[]): string =>
  file([
    ['Date', 'Property', 'Home', 'Category', 'Line', 'Amount', 'Vendor', 'Description', 'Receipt'],
    ...costs.map((cost) => [
      cost.day,
      cost.property,
      cost.home ?? '',
      EXPENSE_CATEGORY_LABELS[cost.category],
      lineOf(cost.category),
      centsToDecimal(cost.cents),
      cost.vendor ?? '',
      cost.description ?? '',
      cost.receipts.join('; '),
    ]),
  ]);
