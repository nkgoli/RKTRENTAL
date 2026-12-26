import { describe, expect, it } from 'vitest';
import {
  daysDue,
  dueInMonths,
  INTERVALS,
  intervalFrom,
  nextDue,
  type Rhythm,
} from '@/lib/expenses/repeating';

const d = (day: string) => new Date(`${day}T00:00:00.000Z`);
const day = (date: Date | null) => date?.toISOString().slice(0, 10) ?? null;
const every = (everyMonths: number, startsOn: string, endsOn?: string): Rhythm => ({
  everyMonths,
  startsOn: d(startsOn),
  endsOn: endsOn ? d(endsOn) : null,
});
const days = (rhythm: Rhythm, from: string, until: string) =>
  daysDue(rhythm, d(from), d(until)).map(day);

describe('a cost that repeats', () => {
  it('is due on the same day of the month, from its first one on', () => {
    expect(days(every(1, '2026-10-15'), '2026-01-01', '2027-01-15')).toEqual([
      '2026-10-15',
      '2026-11-15',
      '2026-12-15',
      '2027-01-15',
    ]);
    expect(days(every(3, '2026-02-01'), '2026-02-02', '2026-12-31')).toEqual([
      '2026-05-01',
      '2026-08-01',
      '2026-11-01',
    ]);
    expect(days(every(6, '2025-11-10'), '2026-01-01', '2026-12-31')).toEqual([
      '2026-05-10',
      '2026-11-10',
    ]);
    expect(days(every(12, '2024-03-31'), '2026-01-01', '2027-12-31')).toEqual([
      '2026-03-31',
      '2027-03-31',
    ]);
    expect(days(every(1, '2026-10-15'), '2026-10-16', '2026-11-14')).toEqual([]);
    expect(days(every(1, '2027-10-15'), '2026-01-01', '2026-12-31')).toEqual([]);
  });

  it('comes on the last day of a month that is too short, and goes back to its own after it', () => {
    expect(days(every(1, '2027-01-31'), '2027-01-01', '2027-05-31')).toEqual([
      '2027-01-31',
      '2027-02-28',
      '2027-03-31',
      '2027-04-30',
      '2027-05-31',
    ]);
    expect(days(every(12, '2024-02-29'), '2024-01-01', '2028-12-31')).toEqual([
      '2024-02-29',
      '2025-02-28',
      '2026-02-28',
      '2027-02-28',
      '2028-02-29',
    ]);
  });

  it('is over after its last day', () => {
    const rhythm = every(1, '2026-10-15', '2026-12-15');
    expect(days(rhythm, '2026-01-01', '2027-12-31')).toEqual([
      '2026-10-15',
      '2026-11-15',
      '2026-12-15',
    ]);
    expect(day(nextDue(rhythm, d('2026-11-15')))).toBe('2026-12-15');
    expect(nextDue(rhythm, d('2026-12-15'))).toBeNull();
    expect(nextDue(every(1, '2026-10-15', '2026-12-14'), d('2026-11-15'))).toBeNull();
  });

  it('is due next after a day, however long that takes', () => {
    for (const months of INTERVALS) {
      const rhythm = every(months, '2026-01-31');
      const all = days(rhythm, '2026-01-31', '2029-01-31');
      all.slice(1).forEach((next, index) => {
        expect(day(nextDue(rhythm, d(all[index]!)))).toBe(next);
        const before = new Date(d(next!).getTime() - 86_400_000);
        expect(day(nextDue(rhythm, before))).toBe(next);
      });
      // Before it has begun it is due when it begins.
      expect(day(nextDue(rhythm, d('2020-05-05')))).toBe('2026-01-31');
      expect(day(nextDue(rhythm, d('2026-01-30')))).toBe('2026-01-31');
    }
  });

  it('counts in the months it is still due in', () => {
    const cost = { ...every(1, '2026-10-31'), amountCents: 12_000, nextOn: d('2026-12-31') };
    expect(dueInMonths(cost, ['2026-11', '2026-12', '2027-01', '2027-02'])).toEqual({
      '2026-12': 12_000,
      '2027-01': 12_000,
      '2027-02': 12_000,
    });
    const yearly = { ...every(12, '2026-03-01'), amountCents: 90_000, nextOn: d('2027-03-01') };
    expect(dueInMonths(yearly, ['2026-12', '2027-01', '2027-02'])).toEqual({});
    expect(dueInMonths(yearly, ['2027-02', '2027-03'])).toEqual({ '2027-03': 90_000 });
    // It ends before.
    expect(
      dueInMonths({ ...cost, endsOn: d('2027-01-15') }, ['2026-12', '2027-01', '2027-02']),
    ).toEqual({ '2026-12': 12_000 });
  });

  it('has a rhythm that a form can choose', () => {
    expect(['1', '3', '6', '12', 1, 12].map(intervalFrom)).toEqual([1, 3, 6, 12, 1, 12]);
    expect(['', '0', '2', '1.0', 'monthly', null, undefined].map(intervalFrom)).toEqual(
      Array(7).fill(null),
    );
  });
});
