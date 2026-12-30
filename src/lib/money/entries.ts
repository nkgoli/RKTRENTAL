import type { PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import type { ExpenseCategoryValue } from '@/lib/expenses/core';
import { listExpenses } from '@/lib/expenses/service';
import { expenseView, type ExpenseView } from '@/lib/expenses/view';
import type { IncomeCategoryValue } from '@/lib/income/core';
import { listIncome } from '@/lib/income/service';
import { incomeView, type IncomeView } from '@/lib/income/view';
import { addMonths, monthStart } from '@/lib/ledger/core';
import { monthsOf, type Span } from './books';

/** As many as are shown at once. All of them are in the lists of the returns. */
export const MOST_ENTRIES = 30;

export type Entries<View> = { entries: View[]; more: boolean };
/** One kind of thing in a month or a year, for one property or all of them. */
export type Behind<Kind> = { propertyId?: string; kind: Kind; span: Span };

const PAGE = { skip: 0, take: MOST_ENTRIES + 1 };

function within<Kind>({ propertyId, kind, span }: Behind<Kind>) {
  const months = monthsOf(span);
  const before = monthStart(addMonths(months[months.length - 1], 1));
  return { propertyId, category: kind, from: monthStart(months[0]), before };
}

const shown = <Row, View>(rows: Row[], view: (row: Row) => View): Entries<View> => ({
  entries: rows.slice(0, MOST_ENTRIES).map(view),
  more: rows.length > MOST_ENTRIES,
});

/** What was spent on it. */
export async function loadCosts(
  organizationId: string,
  behind: Behind<ExpenseCategoryValue>,
  client: PrismaClient = db,
): Promise<Entries<ExpenseView>> {
  const filter = within(behind);
  const rows = await listExpenses(organizationId, filter, PAGE, client);
  return shown(rows, (row) => expenseView(row, filter.before));
}

/** What came in for it. */
export async function loadOtherIncome(
  organizationId: string,
  behind: Behind<IncomeCategoryValue>,
  client: PrismaClient = db,
): Promise<Entries<IncomeView>> {
  const filter = within(behind);
  const rows = await listIncome(organizationId, filter, PAGE, client);
  return shown(rows, (row) => incomeView(row, filter.before));
}
