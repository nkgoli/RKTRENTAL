import { EXPENSE_CATEGORIES, EXPENSE_CATEGORY_LABELS } from '@/lib/expenses/core';
import type { EntryKind } from '@/lib/expenses/entry';
import type { ExpenseView, RepeatingView } from '@/lib/expenses/view';
import { INCOME_CATEGORIES, INCOME_CATEGORY_LABELS } from '@/lib/income/core';
import type { IncomeView, RepeatingIncomeView } from '@/lib/income/view';

type Kind = {
  categories: readonly string[];
  labels: Record<string, string>;
  /** The fields of its form. */
  day: string;
  party: { name: string; label: string };
  /** Its list on the pages of the returns, what is done there, and what is in it. */
  list: string;
  add: string;
  entries: string;
  /** Where it is one of several things in a panel. */
  title: string;
  repeating: string;
};

/** What is different about costs and other income where they are listed and entered. */
export const KINDS: Record<EntryKind, Kind> = {
  cost: {
    categories: EXPENSE_CATEGORIES,
    labels: EXPENSE_CATEGORY_LABELS,
    day: 'occurredOn',
    party: { name: 'vendor', label: 'Vendor' },
    list: 'Expenses',
    add: 'Add expense',
    entries: 'expenses',
    title: 'Costs',
    repeating: 'Repeating costs',
  },
  income: {
    categories: INCOME_CATEGORIES,
    labels: INCOME_CATEGORY_LABELS,
    day: 'receivedOn',
    party: { name: 'payer', label: 'Paid by' },
    list: 'Other income',
    add: 'Add income',
    entries: 'entries',
    title: 'Other income',
    repeating: 'Repeating income',
  },
};

/** One of them, and what it comes back as. */
export type EntryView = ExpenseView | IncomeView;
export type RepeatingEntry = RepeatingView | RepeatingIncomeView;

export const kindOf = (entry: EntryView | RepeatingEntry): EntryKind =>
  'vendor' in entry ? 'cost' : 'income';
export const labelOf = (entry: EntryView | RepeatingEntry): string =>
  KINDS[kindOf(entry)].labels[entry.category];
/** Who was paid, or who paid. */
export const partyOf = (entry: EntryView | RepeatingEntry): string | null =>
  'vendor' in entry ? entry.vendor : entry.payer;
/** What it is one time of. */
export const repeatOf = (entry: EntryView): string | null =>
  'vendor' in entry ? entry.repeatingCostId : entry.repeatingIncomeId;
