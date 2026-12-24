import type { PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import type { ExpenseCategoryValue } from '@/lib/expenses/core';
import { listExpenses } from '@/lib/expenses/service';
import { expenseView, type ExpenseView } from '@/lib/expenses/view';
import { addMonths, monthStart } from '@/lib/ledger/core';
import { monthsOf, type Span } from './books';

/** As many as are shown at once. All of them are among the expenses of the returns. */
export const MOST_COSTS = 30;

export type Costs = { costs: ExpenseView[]; more: boolean };

/** What was spent on one kind of thing in a month or a year, for one property or all of them. */
export async function loadCosts(
  organizationId: string,
  { propertyId, kind, span }: { propertyId?: string; kind: ExpenseCategoryValue; span: Span },
  client: PrismaClient = db,
): Promise<Costs> {
  const months = monthsOf(span);
  const before = monthStart(addMonths(months[months.length - 1], 1));
  const rows = await listExpenses(
    organizationId,
    { propertyId, category: kind, from: monthStart(months[0]), before },
    { skip: 0, take: MOST_COSTS + 1 },
    client,
  );
  return {
    costs: rows.slice(0, MOST_COSTS).map((row) => expenseView(row, before)),
    more: rows.length > MOST_COSTS,
  };
}
