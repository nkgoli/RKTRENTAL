import { trendOf } from '@/components/dashboard/trend';
import {
  bucketOfMonth,
  monthBucket,
  type ResolvedPeriod,
  type SeriesPoint,
} from '@/lib/returns/period';

/** A small line needs six points that aren't all the same. */
const line = (values: number[]) =>
  values.length >= 6 && new Set(values).size > 1 && values.every(Number.isFinite)
    ? values
    : undefined;

/**
 * The change and the small line on the cards. The month (or quarter) that is still running is left
 * out: after a day or two of it, everything would seem to have collapsed.
 */
export function cardSeries(
  points: readonly SeriesPoint[],
  { granularity }: Pick<ResolvedPeriod, 'granularity'>,
  now: Date,
) {
  const running = bucketOfMonth(monthBucket(now), granularity);
  const whole = points.filter(({ month }) => month < running);
  const noi = whole.map((point) => point.incomeCents - point.expensesCents);
  // Without income there is no ratio.
  const ratio = whole.map((point) =>
    point.incomeCents > 0 ? point.expensesCents / point.incomeCents : NaN,
  );
  return {
    noi: { trend: trendOf(noi), spark: line(noi) },
    expenseRatio: { trend: trendOf(ratio, false), spark: line(ratio) },
  };
}
