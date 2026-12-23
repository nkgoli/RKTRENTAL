import { describe, expect, it } from 'vitest';
import { sampleDays } from '../../prisma/sample-days';
import { monthKey } from '@/lib/ledger/core';

/** Every day of two years, with a February 29 among them. */
const everyDay = Array.from(
  { length: 731 },
  (_, day) => new Date(Date.UTC(2027, 0, 1 + day, 15, 30)),
);
const monthsBetween = (from: Date, until: Date) =>
  12 * (until.getUTCFullYear() - from.getUTCFullYear()) + until.getUTCMonth() - from.getUTCMonth();

describe('sample data', () => {
  it('has leases that run on the day it is made and end one after the other', () => {
    for (const now of everyDay) {
      const days = sampleDays(now);
      const today = new Date(now.toISOString().slice(0, 10));
      const terms = Array.from({ length: 41 }, (_, index) => days.term(index));
      for (const { startDate, endDate } of terms) {
        // Whole months, a year of them behind it.
        const next = days.before(endDate, -1);
        expect([startDate.getUTCDate(), next.getUTCDate()]).toEqual([1, 1]);
        expect([12, 18, 24]).toContain(monthsBetween(startDate, next));
        expect(monthKey(startDate) <= days.months[0]).toBe(true);
        expect(endDate >= today).toBe(true);
      }
      expect(new Set(terms.map(({ endDate }) => endDate.getTime())).size).toBe(13);
    }
  });

  it('never has a payment that is still to come', () => {
    for (const now of everyDay) {
      const days = sampleDays(now);
      expect(days.months).toHaveLength(12);
      expect(days.months.at(-1)).toBe(now.toISOString().slice(0, 7));
      expect(days.months.every((month) => days.past(month, 1))).toBe(true);
      for (const day of [1, 3, 5]) {
        const paid = days.past(days.months[11], day);
        expect(paid?.getUTCDate() ?? null).toBe(day <= now.getUTCDate() ? day : null);
      }
      expect(days.ago(1, '23:59') < now).toBe(true);
    }
  });
});
