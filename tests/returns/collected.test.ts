import { describe, expect, it } from 'vitest';
import { collectionMonths } from '@/lib/returns/collected';
import type { RentSchedule } from '@/lib/ledger/core';

const now = new Date('2026-10-14T12:00:00.000Z');
const day = (value: string) => new Date(`${value}T00:00:00.000Z`);
const schedule = (dates: Pick<RentSchedule, 'startDate' | 'endDate'> & Partial<RentSchedule>) => ({
  id: 'L',
  status: 'ACTIVE' as const,
  term: 'FIXED' as const,
  monthlyRentCents: 100_000,
  lateFeeCents: 0,
  graceDays: 5,
  steps: null,
  extras: [],
  nextStart: null,
  ...dates,
});

describe('rent due beside rent received', () => {
  it('plots expected rent beside the money received in each of the last six months', () => {
    const series = collectionMonths(
      [schedule({ startDate: day('2026-09-16'), endDate: day('2027-01-31') })],
      new Map([
        ['2026-09', 100_000],
        ['2026-10', 85_000],
      ]),
      now,
    );

    expect(series.map((month) => month.key)).toEqual([
      '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10',
    ]);
    // It began in the middle of September.
    expect(series.at(-2)).toMatchObject({ dueCents: 50_000, collectedCents: 100_000 });
    expect(series.at(-1)).toMatchObject({ dueCents: 100_000, collectedCents: 85_000 });
  });

  it('expects what a manager made of the rent, for its first days as well', () => {
    const lease = schedule({ startDate: day('2026-08-16'), endDate: day('2027-07-31') });
    const change = (key: string, amount: string, originalAmount: string | null) => ({
      description: `${key.split('-').length === 3 ? 'prorated' : 'rent'}:${lease.id}:${key}`,
      amount,
      originalAmount,
    });
    const charges = [
      change('2026-08-16', '100.00', '516.13'),
      change('2026-09', '0.00', '1000.00'),
      // Charged at another rent, and nobody has changed that since.
      change('2026-10', '900.00', null),
      { description: 'Lost key', amount: '10.00', originalAmount: '20.00' },
    ];
    const due = (rows: typeof charges) =>
      collectionMonths([lease], new Map(), now, 6, rows)
        .slice(-3)
        .map(({ dueCents }) => dueCents);
    expect(due([])).toEqual([51_613, 100_000, 100_000]);
    expect(due(charges)).toEqual([10_000, 0, 100_000]);
  });

  it('expects no rent after somebody left, before they come, or for a lease that was called off', () => {
    const lease = (status: RentSchedule['status'], startDate: string, endDate: string) =>
      schedule({ status, startDate: day(startDate), endDate: day(endDate) });
    const series = collectionMonths(
      [
        lease('ENDED', '2026-01-01', '2026-08-31'),
        lease('TERMINATED', '2026-09-10', '2026-09-10'),
        lease('ACTIVE', '2026-11-01', '2027-10-31'),
      ],
      new Map([['2026-10', 200_000]]),
      now,
    );
    expect(series.map(({ dueCents, collectedCents }) => [dueCents, collectedCents])).toEqual([
      [100_000, 0], [100_000, 0], [100_000, 0], [100_000, 0], [0, 0], [0, 200_000],
    ]);
  });

  it('counts a month once when a lease was renewed partway through it', () => {
    const [startDate, endDate] = [day('2026-08-16'), day('2027-08-15')];
    const series = collectionMonths(
      [
        schedule({
          startDate: day('2025-08-16'),
          endDate: day('2026-08-15'),
          nextStart: startDate,
          nextRent: startDate,
        }),
        schedule({ startDate, endDate }),
      ],
      new Map(),
      now,
    );
    expect(new Set(series.map(({ dueCents }) => dueCents))).toEqual(new Set([100_000]));
  });
});
