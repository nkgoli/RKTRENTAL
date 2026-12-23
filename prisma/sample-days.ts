import { addMonths, dayBefore, monthKey, monthStart, startOfUtcDay } from '../src/lib/ledger/core';

const DAY_MS = 86_400_000;

/**
 * The days of the sample data follow the day it is made on: twelve months of rent so far, and leases
 * that end one after the other in the year ahead.
 */
export function sampleDays(now: Date) {
  const today = startOfUtcDay(now);
  const month = (offset: number) => addMonths(monthKey(today), offset);
  const first = (offset: number) => monthStart(month(offset));
  const last = (offset: number) => dayBefore(first(offset + 1));
  return {
    month,
    first,
    last,
    /** This month and the eleven before it. */
    months: Array.from({ length: 12 }, (_, index) => month(index - 11)),
    /** A number of days before another day, at a time. */
    before: (day: Date, days: number, time = '00:00') =>
      new Date(day.getTime() - days * DAY_MS + Date.parse(`1970-01-01T${time}:00.000Z`)),
    ago: (days: number, time = '00:00') =>
      new Date(today.getTime() - days * DAY_MS + Date.parse(`1970-01-01T${time}:00.000Z`)),
    /** A day of a month, once it has come. */
    past: (monthName: string, day: number) => {
      const date = new Date(monthStart(monthName).getTime() + (day - 1) * DAY_MS);
      return date <= today ? date : null;
    },
    /** A lease of 12, 18 or 24 months that covers all of these twelve. */
    term: (index: number) => {
      const ends = index % 13;
      const length = ends === 0 ? 12 : ends <= 6 ? 18 : 24;
      return { startDate: first(ends + 1 - length), endDate: last(ends) };
    },
  };
}

export type SampleDays = ReturnType<typeof sampleDays>;
