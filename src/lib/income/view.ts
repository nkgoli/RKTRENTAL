import { dayView, type ComingView, type DayView } from '@/lib/expenses/view';
import type { RepeatingIncomeRow } from './repeats';
import type { IncomeRow } from './service';

/** Other income as the browser gets it. */
export type IncomeView = Omit<IncomeRow, 'receivedOn'> & DayView;

/** `ahead` is the first day that no total counts yet. */
export const incomeView = ({ receivedOn, ...row }: IncomeRow, ahead: Date): IncomeView => ({
  ...row,
  ...dayView(receivedOn, ahead),
});

export type RepeatingIncomeView = ComingView<RepeatingIncomeRow>;
