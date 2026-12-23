import { describe, expect, it } from 'vitest';
import { rentKey, type RentSchedule } from '@/lib/ledger/core';
import { rentStarts } from '@/lib/leases/monthly';

const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
const now = new Date('2026-12-22T15:00:00Z');
/** Over since the end of August, and nobody has moved out. */
const over: RentSchedule = {
  id: 'L',
  startDate: day('2025-09-01'),
  endDate: day('2026-08-31'),
  monthlyRentCents: 185_000,
  lateFeeCents: 0,
  graceDays: 5,
  rentDueDay: 1,
  status: 'ACTIVE',
  term: 'FIXED',
  nextStart: null,
};
const charged = (...months: string[]) =>
  months.map((month) => ({ description: rentKey('L', month) }));
const starts = (change: Partial<RentSchedule> = {}, charges = charged('2026-08')) =>
  rentStarts({ ...over, ...change }, charges, now);
const months = (...args: Parameters<typeof starts>) => starts(...args).map(({ month }) => month);

describe('the months rent can start again with', () => {
  it('are those since the end date, and the next one', () => {
    expect(starts()).toEqual([
      {
        month: '2026-09',
        due: day('2026-09-01'),
        adds: { from: '2026-09', until: '2026-12', cents: 740_000 },
      },
      {
        month: '2026-10',
        due: day('2026-10-01'),
        adds: { from: '2026-10', until: '2026-12', cents: 555_000 },
      },
      {
        month: '2026-11',
        due: day('2026-11-01'),
        adds: { from: '2026-11', until: '2026-12', cents: 370_000 },
      },
      {
        month: '2026-12',
        due: day('2026-12-01'),
        adds: { from: '2026-12', until: '2026-12', cents: 185_000 },
      },
      // Nothing to add yet: it comes by itself.
      { month: '2027-01', due: day('2027-01-01'), adds: null },
    ]);
  });

  it('go by the day that rent is due on', () => {
    // The lease was over before the 15th, so August 15 is still to charge.
    const mid = { endDate: day('2026-08-14'), rentDueDay: 15 };
    expect(months(mid, charged('2026-07'))[0]).toBe('2026-08');
    expect(months({ ...mid, endDate: day('2026-08-20') })[0]).toBe('2026-09');
  });

  it('leave out what is charged, and what comes after they leave or another lease begins', () => {
    expect(months({}, charged('2026-08', '2026-09', '2026-11'))).toEqual([
      '2026-10',
      '2026-12',
      '2027-01',
    ]);
    const [first] = starts({}, charged('2026-08', '2026-09', '2026-11'));
    expect(first.adds?.cents).toBe(370_000);
    expect(months({ moveOutDate: day('2026-10-15') })).toEqual(['2026-09', '2026-10']);
    expect(months({ nextStart: day('2027-01-01') })).toEqual([
      '2026-09',
      '2026-10',
      '2026-11',
      '2026-12',
    ]);
  });

  it('are none while there is nothing to decide', () => {
    expect(starts({ endDate: day('2026-12-22') })).toEqual([]);
    expect(starts({ nextStart: day('2026-12-22') })).toEqual([]);
    expect(starts({ status: 'ENDED' })).toEqual([]);
    expect(starts({ status: 'DRAFT' })).toEqual([]);
    expect(starts({ monthlyRentCents: 0 })).toEqual([]);
  });
});

describe('the months a lease went on without being charged', () => {
  const on = { term: 'FIXED_THEN_MONTHLY' as const };

  it('are those between its end date and when rent started again', () => {
    const resumed = { ...on, monthlyFrom: day('2026-12-01') };
    expect(starts(resumed, charged('2026-08', '2026-12'))).toEqual([
      {
        month: '2026-09',
        due: day('2026-09-01'),
        adds: { from: '2026-09', until: '2026-11', cents: 555_000 },
      },
      {
        month: '2026-10',
        due: day('2026-10-01'),
        adds: { from: '2026-10', until: '2026-11', cents: 370_000 },
      },
      {
        month: '2026-11',
        due: day('2026-11-01'),
        adds: { from: '2026-11', until: '2026-11', cents: 185_000 },
      },
    ]);
    expect(months(resumed, charged('2026-09', '2026-10', '2026-11'))).toEqual([]);
  });

  it('are none where rent never stopped', () => {
    expect(starts(on)).toEqual([]);
    expect(starts({ ...on, monthlyFrom: day('2026-09-01') })).toEqual([]);
    const monthly = { term: 'MONTHLY' as const, startDate: day('2026-08-01') };
    expect(starts(monthly)).toEqual([]);
    expect(months({ ...monthly, monthlyFrom: day('2026-11-01') })).toEqual(['2026-09', '2026-10']);
  });
});
