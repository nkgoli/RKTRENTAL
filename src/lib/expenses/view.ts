import { formatDate } from '@/lib/properties/format';
import type { RepeatingRow } from './repeats';
import type { ExpenseRow } from './service';

/** The day of an entry. */
export type DayView = {
  /** YYYY-MM-DD */
  day: string;
  /** "Dec 3, 2026" */
  date: string;
  /** Of a month that has not begun, so that no total has it yet. */
  upcoming: boolean;
};

const isoDay = (date: Date) => date.toISOString().slice(0, 10);

/** `ahead` is the first day that no total counts yet. */
export const dayView = (date: Date, ahead: Date): DayView => ({
  day: isoDay(date),
  date: formatDate(date),
  upcoming: date >= ahead,
});

/** An expense as the browser gets it. */
export type ExpenseView = Omit<ExpenseRow, 'occurredOn'> & DayView;

export const expenseView = ({ occurredOn, ...row }: ExpenseRow, ahead: Date): ExpenseView => ({
  ...row,
  ...dayView(occurredOn, ahead),
});

/** When something comes back. */
export type Days = { startsOn: Date; nextOn: Date; endsOn: Date | null };
/** Something that comes back, as the browser gets it: its days as YYYY-MM-DD. */
export type ComingView<Row extends Days> = Omit<Row, keyof Days> & {
  startsOn: string;
  nextOn: string;
  endsOn: string | null;
};
export type RepeatingView = ComingView<RepeatingRow>;

export const repeatingView = <Row extends Days>({
  startsOn,
  nextOn,
  endsOn,
  ...row
}: Row): ComingView<Row> => ({
  ...row,
  startsOn: isoDay(startsOn),
  nextOn: isoDay(nextOn),
  endsOn: endsOn && isoDay(endsOn),
});
