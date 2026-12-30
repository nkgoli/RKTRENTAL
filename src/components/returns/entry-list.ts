import { pageFrom } from '@/components/ui/Pagination';
import { expenseCategoryFrom, type ExpenseCategoryValue } from '@/lib/expenses/core';
import type { EntryKind } from '@/lib/expenses/entry';
import { listRepeating } from '@/lib/expenses/repeats';
import type { EntryFilter } from '@/lib/expenses/search';
import { countExpenses, listExpenses } from '@/lib/expenses/service';
import {
  expenseView,
  repeatingView,
  type Days,
  type ExpenseView,
  type RepeatingView,
} from '@/lib/expenses/view';
import { incomeCategoryFrom, type IncomeCategoryValue } from '@/lib/income/core';
import { listRepeatingIncome } from '@/lib/income/repeats';
import { countIncome, listIncome } from '@/lib/income/service';
import { incomeView, type IncomeView, type RepeatingIncomeView } from '@/lib/income/view';
import type { ResolvedPeriod } from '@/lib/returns/period';

const SIZE = 10;

const isoDay = (date: Date) => date.toISOString().slice(0, 10);

type Page<Kind extends EntryKind, Category, View, Coming> = {
  kind: Kind;
  entries: View[];
  /** Those that come back, whatever the range is. */
  repeating: Coming[];
  category: Category | null;
  search: string;
  /** The same as an address has it. */
  asked: Record<string, string>;
  total: number;
  page: number;
  size: number;
  /** There are more in the range than fit on a page. */
  long: boolean;
  /** The days it is about: YYYY-MM-DD. Without a last one also what is still to come. */
  from: string;
  before: string | null;
};

/** One page of the expenses in a range, or of its other income. */
export type EntryList =
  | Page<'cost', ExpenseCategoryValue, ExpenseView, RepeatingView>
  | Page<'income', IncomeCategoryValue, IncomeView, RepeatingIncomeView>;

/** Where those of one kind come from. */
type Source<Category extends string, Row, View, Coming> = {
  categoryFrom: (asked?: string) => Category | null;
  count: (organizationId: string, filter: EntryFilter<Category>) => Promise<number>;
  list: (
    organizationId: string,
    filter: EntryFilter<Category>,
    at: { skip: number; take: number },
  ) => Promise<Row[]>;
  view: (row: Row, ahead: Date) => View;
  repeating: (
    organizationId: string,
    of: { propertyId?: string; unitId?: string },
  ) => Promise<Coming[]>;
};

/** Those of one property or home, or of all of them, as the address asks for them. */
export async function loadEntries(
  organizationId: string,
  period: ResolvedPeriod,
  asked: { list?: string; category?: string; q?: string; page?: string },
  { propertyId, unitId, now }: { propertyId?: string; unitId?: string; now: Date },
): Promise<EntryList> {
  const search = String(asked.q ?? '')
    .trim()
    .slice(0, 100);
  // No range goes beyond this month. What is dated later has to be found as well.
  const before = period.end > now ? undefined : period.end;
  const range = { propertyId, unitId, from: period.start, before };

  async function pageOf<
    Kind extends EntryKind,
    Category extends string,
    Row,
    View,
    Coming extends Days,
  >(
    kind: Kind,
    { categoryFrom, count, list, view, repeating }: Source<Category, Row, View, Coming>,
  ) {
    const category = categoryFrom(asked.category);
    const filter = { ...range, category: category ?? undefined, search };
    const [total, inRange, coming] = await Promise.all([
      count(organizationId, filter),
      count(organizationId, range),
      repeating(organizationId, { propertyId, unitId }),
    ]);
    const page = pageFrom(asked.page, total, SIZE);
    const rows = await list(organizationId, filter, { skip: (page - 1) * SIZE, take: SIZE });
    return {
      kind,
      entries: rows.map((row) => view(row, period.end)),
      repeating: coming.map(repeatingView),
      category,
      search,
      asked: {
        ...(kind === 'income' && { list: kind }),
        ...(category && { category }),
        ...(search && { q: search }),
      },
      ...{ total, page, size: SIZE, long: inRange > SIZE },
      from: isoDay(period.start),
      before: before ? isoDay(before) : null,
    };
  }

  return asked.list === 'income'
    ? pageOf('income', {
        categoryFrom: incomeCategoryFrom,
        count: countIncome,
        list: listIncome,
        view: incomeView,
        repeating: listRepeatingIncome,
      })
    : pageOf('cost', {
        categoryFrom: expenseCategoryFrom,
        count: countExpenses,
        list: listExpenses,
        view: expenseView,
        repeating: listRepeating,
      });
}
