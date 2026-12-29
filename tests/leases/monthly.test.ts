import { describe, expect, it } from 'vitest';
import { partKey, rentKey, type LedgerCharge, type RentSchedule } from '@/lib/ledger/core';
import { earlierStarts, rentStarts, type RentStart } from '@/lib/leases/monthly';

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
  steps: null,
  extras: [],
  status: 'ACTIVE',
  term: 'FIXED',
  nextStart: null,
};
const rent = (month: string, change: Partial<LedgerCharge> = {}): LedgerCharge => ({
  leaseId: 'L',
  kind: 'RENT',
  amountCents: 185_000,
  dueDate: day(`${month}-01`),
  description: rentKey('L', month),
  ...change,
});
const charged = (...months: string[]) => months.map((month) => rent(month));
/** Rent from a month on, with what choosing it adds. */
const start = (month: string, last?: string, cents = 0): RentStart => ({
  month,
  due: day(`${month}-01`),
  until: null,
  adds: last ? { last: day(`${last}-01`), cents } : null,
});
const starts = (change: Partial<RentSchedule> = {}, charges = charged('2026-08')) =>
  rentStarts({ ...over, ...change }, charges, now);
const months = (...args: Parameters<typeof starts>) => starts(...args).map(({ month }) => month);

describe('the months rent can start again with', () => {
  it('are those since the end date, and the next one', () => {
    expect(starts()).toEqual([
      start('2026-09', '2026-12', 740_000),
      start('2026-10', '2026-12', 555_000),
      start('2026-11', '2026-12', 370_000),
      start('2026-12', '2026-12', 185_000),
      // Nothing to add yet: it comes by itself.
      start('2027-01'),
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

  it('begin with the rest of a month that was charged up to the end date', () => {
    const mid = { endDate: day('2026-11-15') };
    const half = rent('2026-11', { amountCents: 92_500, coversThrough: day('2026-11-15') });
    expect(starts(mid, [half])).toEqual([
      {
        month: '2026-11',
        due: day('2026-11-16'),
        until: day('2026-11-30'),
        adds: { last: day('2026-12-01'), cents: 92_500 + 185_000 },
      },
      start('2026-12', '2026-12', 185_000),
      start('2027-01'),
    ]);
    // All of it was charged, as it used to be.
    expect(months(mid, charged('2026-11'))).toEqual(['2026-12', '2027-01']);
    // They leave before the month is over, or the next lease begins in it.
    const [rest] = starts({ ...mid, moveOutDate: day('2026-11-20') }, [half]);
    expect(rest).toMatchObject({ until: day('2026-11-20'), adds: { cents: 30_833 } });
    expect(starts({ ...mid, nextStart: day('2026-11-21') }, [half])).toEqual([]);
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
      start('2026-09', '2026-11', 555_000),
      start('2026-10', '2026-11', 370_000),
      start('2026-11', '2026-11', 185_000),
    ]);
    expect(months(resumed, charged('2026-09', '2026-10', '2026-11'))).toEqual([]);
  });

  it('are only the days before it, where it started again within a month', () => {
    const half = rent('2026-11', { amountCents: 92_500, coversThrough: day('2026-11-15') });
    const resumed = { ...on, endDate: day('2026-11-15'), monthlyFrom: day('2026-12-01') };
    expect(starts(resumed, [half, rent('2026-12')])).toEqual([
      {
        month: '2026-11',
        due: day('2026-11-16'),
        until: day('2026-11-30'),
        adds: { last: day('2026-11-16'), cents: 92_500 },
      },
    ]);
    const added = rent('2026-11', {
      amountCents: 92_500,
      dueDate: day('2026-11-16'),
      description: partKey('L', day('2026-11-16')),
    });
    expect(starts(resumed, [half, added, rent('2026-12')])).toEqual([]);
  });

  it('are not what it goes on with, where that is due later in the same month', () => {
    const resumed = {
      ...on,
      endDate: day('2026-10-15'),
      rentDueDay: 16,
      monthlyFrom: day('2027-01-16'),
    };
    expect(starts(resumed, []).map(({ due }) => due)).toEqual([
      day('2026-10-16'),
      day('2026-11-16'),
      day('2026-12-16'),
    ]);
  });

  it('are none where rent never stopped', () => {
    expect(starts(on)).toEqual([]);
    expect(starts({ ...on, monthlyFrom: day('2026-09-01') })).toEqual([]);
    const monthly = { term: 'MONTHLY' as const, startDate: day('2026-08-01') };
    expect(starts(monthly)).toEqual([]);
    expect(months({ ...monthly, monthlyFrom: day('2026-11-01') })).toEqual(['2026-09', '2026-10']);
  });
});

describe('the months from before a ledger began', () => {
  type Home = Parameters<typeof earlierStarts>[0];
  const lease = (
    change: Partial<Home> = {},
    others: Partial<Home['unit']['leases'][number]>[] = [],
  ) => {
    const own = {
      id: 'L',
      startDate: day('2026-09-01'),
      endDate: day('2027-08-31'),
      monthlyRent: '1850.00',
      lateFee: '0',
      graceDays: 5,
      rentDueDay: 1,
      rentSteps: null,
      rentExtras: null,
      comingRent: null,
      status: 'ACTIVE' as const,
      moveOutDate: null,
      term: 'FIXED' as const,
      monthlyFrom: null,
      chargedFrom: null,
      prorateFirstMonth: true,
      prorateLastMonth: true,
      tenants: [{ tenantId: 'alex', joinedOn: null }],
      formerTenants: [],
      ...change,
    };
    return { ...own, unit: { leases: [own, ...others.map((other) => ({ ...own, ...other }))] } };
  };
  const earlier = (home = lease(), charges = charged('2026-12')) =>
    earlierStarts(home, charges, now);
  const list = (...args: Parameters<typeof earlier>) => earlier(...args).map(({ month }) => month);

  it('are those since the lease began that nobody was charged for', () => {
    expect(earlier()).toEqual([
      start('2026-09', '2026-11', 555_000),
      start('2026-10', '2026-11', 370_000),
      start('2026-11', '2026-11', 185_000),
    ]);
    // Also in between, where the first payment was for a later month.
    expect(list(lease(), charged('2026-09', '2026-11', '2026-12'))).toEqual(['2026-10']);
    expect(list(lease(), charged('2026-09', '2026-10', '2026-11', '2026-12'))).toEqual([]);
  });

  it('are there while the lease runs, not before it is signed or once it is over', () => {
    for (const status of ['DRAFT', 'ENDED', 'TERMINATED'] as const)
      expect(list(lease({ status, startDate: day('2026-10-16') }), [])).toEqual([]);
  });

  it('go back twelve months at most', () => {
    const old = lease({ startDate: day('2024-03-01') });
    expect(list(old)).toHaveLength(12);
    expect(list(old)[0]).toBe('2025-12');
  });

  it('have the first days of the lease, by the day', () => {
    const mid = lease({ startDate: day('2026-10-16') });
    const [first, ...rest] = earlier(mid);
    expect(first).toEqual({
      month: '2026-10',
      due: day('2026-10-16'),
      until: day('2026-10-31'),
      adds: { last: day('2026-11-01'), cents: 95_484 + 185_000 },
    });
    expect(rest.map(({ month }) => month)).toEqual(['2026-11']);
    // They are free, charged already, or on the lease that this one renews.
    expect(list({ ...mid, prorateFirstMonth: false })).toEqual(['2026-11']);
    const days = rent('2026-10', {
      dueDate: day('2026-10-16'),
      description: partKey('L', day('2026-10-16')),
    });
    expect(list(mid, [days, rent('2026-12')])).toEqual(['2026-11']);
    const before = { id: 'K', startDate: day('2025-10-16'), endDate: day('2026-10-15') };
    const renewal = lease({ startDate: day('2026-10-16') }, [before]);
    expect(list(renewal)).toEqual(['2026-11']);
    // Somebody else had the home before.
    const other = lease({ startDate: day('2026-10-16') }, [
      { ...before, tenants: [{ tenantId: 'sam', joinedOn: null }] },
    ]);
    expect(list(other)).toEqual(['2026-10', '2026-11']);
  });

  it('leave out what is offered as missing, and leases that don’t run', () => {
    const resumed = lease({
      startDate: day('2025-09-01'),
      endDate: day('2026-08-31'),
      term: 'FIXED_THEN_MONTHLY',
      monthlyFrom: day('2026-12-01'),
    });
    expect(list(resumed).at(-1)).toBe('2026-08');
    expect(list(lease({ startDate: day('2026-12-05') }), [])).toEqual([]);
    expect(list(lease({ startDate: day('2027-01-01') }), [])).toEqual([]);
    expect(list(lease({ status: 'ENDED' }))).toEqual([]);
    expect(list(lease({ status: 'DRAFT' }))).toEqual([]);
    expect(list(lease({ monthlyRent: '0' }))).toEqual([]);
  });
});
