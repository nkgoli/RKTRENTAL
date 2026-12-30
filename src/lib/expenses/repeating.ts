import { addMonths, monthKey, monthStart, type Cents } from '@/lib/ledger/core';

/** How many months there can be from one time to the next. */
export const INTERVALS = [1, 3, 6, 12] as const;
export type Interval = (typeof INTERVALS)[number];

export const INTERVAL_LABELS: Record<Interval, string> = {
  1: 'Every month',
  3: 'Every 3 months',
  6: 'Every 6 months',
  12: 'Every year',
};
/** What stands behind an amount: "$120 a month" */
export const INTERVAL_RATES: Record<Interval, string> = {
  1: 'a month',
  3: 'every 3 months',
  6: 'every 6 months',
  12: 'a year',
};

export const intervalFrom = (value: unknown): Interval | null =>
  INTERVALS.find((months) => String(months) === String(value)) ?? null;

/** When a cost or other income comes back. */
export type Rhythm = {
  everyMonths: number;
  /** It is due on this day of the month. */
  startsOn: Date;
  /** None is due after this day. */
  endsOn: Date | null;
};

/** A day of one month (YYYY-MM). A 31st is the last day of a shorter month. */
function dayIn(month: string, day: number): Date {
  const date = monthStart(month);
  const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day, last));
  return date;
}

/** Every day it is due from one on until another, with both. */
export function daysDue({ everyMonths, startsOn, endsOn }: Rhythm, from: Date, until: Date): Date[] {
  const days: Date[] = [];
  const end = endsOn && endsOn < until ? endsOn : until;
  const first = monthKey(startsOn);
  for (let turn = 0; ; turn++) {
    const day = dayIn(addMonths(first, turn * everyMonths), startsOn.getUTCDate());
    if (day > end) return days;
    if (day >= from) days.push(day);
  }
}

/** The first day it is due after another, if there is one. */
export function nextDue(rhythm: Rhythm, after: Date): Date | null {
  const from = new Date(after.getTime() + 86_400_000);
  const until = dayIn(addMonths(monthKey(from), rhythm.everyMonths), 31);
  return daysDue(rhythm, from, until > rhythm.startsOn ? until : rhythm.startsOn)[0] ?? null;
}

/**
 * Every day it was due and isn't entered for yet. Somebody who saves a form of yesterday brings back a
 * day that was entered this morning.
 */
export function daysMissing(
  rhythm: Rhythm & { nextOn: Date },
  entered: readonly Date[],
  today: Date,
): Date[] {
  const there = new Set(entered.map((day) => day.getTime()));
  return daysDue(rhythm, rhythm.nextOn, today).filter((day) => !there.has(day.getTime()));
}

/** The day it counts from after a change. One of the 31st stays one, also when a shorter month comes next. */
export function countsFrom(before: Rhythm, everyMonths: Interval, nextOn: Date): Date {
  const same =
    everyMonths === before.everyMonths &&
    daysDue({ ...before, endsOn: null }, nextOn, nextOn).length > 0;
  return same ? before.startsOn : nextOn;
}

/** What is still to come of it in each of some months (YYYY-MM). */
export function dueInMonths(
  its: Rhythm & { amountCents: Cents; nextOn: Date },
  months: readonly string[],
): Record<string, Cents> {
  const due: Record<string, Cents> = {};
  for (const day of daysDue(its, its.nextOn, dayIn(months[months.length - 1], 31))) {
    const month = monthKey(day);
    if (months.includes(month)) due[month] = (due[month] ?? 0) + its.amountCents;
  }
  return due;
}
