import { formatDate } from '@/lib/properties/format';
import type { ExpenseRow } from './service';

/** An expense as the browser gets it. */
export type ExpenseView = Omit<ExpenseRow, 'occurredOn'> & {
  /** YYYY-MM-DD */
  day: string;
  /** "Dec 3, 2026" */
  date: string;
  /** Of a month that has not begun, so that no total has it yet. */
  upcoming: boolean;
};

/** `ahead` is the first day that no total counts yet. */
export const expenseView = ({ occurredOn, ...row }: ExpenseRow, ahead: Date): ExpenseView => ({
  ...row,
  day: occurredOn.toISOString().slice(0, 10),
  date: formatDate(occurredOn),
  upcoming: occurredOn >= ahead,
});
