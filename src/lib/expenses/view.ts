import { formatDate } from '@/lib/properties/format';
import type { RepeatingRow } from './repeats';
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

const isoDay = (date: Date) => date.toISOString().slice(0, 10);

/** `ahead` is the first day that no total counts yet. */
export const expenseView = ({ occurredOn, ...row }: ExpenseRow, ahead: Date): ExpenseView => ({
  ...row,
  day: isoDay(occurredOn),
  date: formatDate(occurredOn),
  upcoming: occurredOn >= ahead,
});

/** A cost that comes back, as the browser gets it: the days as YYYY-MM-DD. */
export type RepeatingView = Omit<RepeatingRow, 'startsOn' | 'nextOn' | 'endsOn'> & {
  startsOn: string;
  nextOn: string;
  endsOn: string | null;
};

export const repeatingView = ({
  startsOn,
  nextOn,
  endsOn,
  ...row
}: RepeatingRow): RepeatingView => ({
  ...row,
  startsOn: isoDay(startsOn),
  nextOn: isoDay(nextOn),
  endsOn: endsOn && isoDay(endsOn),
});
