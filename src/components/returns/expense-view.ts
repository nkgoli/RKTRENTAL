import { pageFrom } from '@/components/ui/Pagination';
import { expenseCategoryFrom, type ExpenseCategoryValue } from '@/lib/expenses/core';
import { countExpenses, listExpenses } from '@/lib/expenses/service';
import { expenseView, type ExpenseView } from '@/lib/expenses/view';
import type { ResolvedPeriod } from '@/lib/returns/period';

const SIZE = 10;

const isoDay = (date: Date) => date.toISOString().slice(0, 10);

/** One page of the expenses in a range. */
export type ExpenseList = {
  expenses: ExpenseView[];
  total: number;
  page: number;
  size: number;
  /** There are more in the range than fit on a page. */
  long: boolean;
  category: ExpenseCategoryValue | null;
  search: string;
  /** The same as an address has it. */
  asked: Record<string, string>;
  /** The days it is about: YYYY-MM-DD. Without a last one also what is still to come. */
  from: string;
  before: string | null;
};

/** The expenses of one property or home, or of all of them, as the address asks for them. */
export async function loadExpenseList(
  organizationId: string,
  period: ResolvedPeriod,
  asked: { category?: string; q?: string; page?: string },
  { propertyId, unitId, now }: { propertyId?: string; unitId?: string; now: Date },
): Promise<ExpenseList> {
  const category = expenseCategoryFrom(asked.category);
  const search = String(asked.q ?? '')
    .trim()
    .slice(0, 100);
  // No range goes beyond this month. An expense that is dated later has to be found as well.
  const before = period.end > now ? undefined : period.end;
  const range = { propertyId, unitId, from: period.start, before };
  const filter = { ...range, category: category ?? undefined, search };
  const [total, inRange] = await Promise.all([
    countExpenses(organizationId, filter),
    countExpenses(organizationId, range),
  ]);
  const page = pageFrom(asked.page, total, SIZE);
  const rows = await listExpenses(organizationId, filter, { skip: (page - 1) * SIZE, take: SIZE });
  return {
    expenses: rows.map((row) => expenseView(row, period.end)),
    total,
    page,
    size: SIZE,
    long: inRange > SIZE,
    category,
    search,
    asked: { ...(category && { category }), ...(search && { q: search }) },
    from: isoDay(period.start),
    before: before ? isoDay(before) : null,
  };
}
