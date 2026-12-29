import { describe, expect, it } from 'vitest';
import {
  computeBalance,
  dueDateIn,
  highestRent,
  missingRent,
  readExtras,
  rentDueIn,
  rentKey,
  rentOn,
  rentParts,
  rentTerms,
  formatUsd,
  type LedgerCharge,
  type RentExtra,
  type RentSchedule,
} from '@/lib/ledger/core';
import {
  changedSince,
  extraStamp,
  extraViews,
  firstCharged,
  goingOn,
  keptOn,
  extrasFrom,
  lastDayOf,
  leftWith,
  listed,
  monthsToChoose,
  onPaper,
  partText,
  storedExtras,
  whenText,
  wholeRent,
  withParts,
} from '@/lib/ledger/extras';
import { assessLateFee, feeAhead, feesToAdd, type FeeLease } from '@/lib/ledger/late-fees';
import { missingFirstRent, planSetupCharges } from '@/lib/ledger/lease-setup';

const d = (day: string) => new Date(`${day}T00:00:00.000Z`);
const extra = (over: Partial<RentExtra> = {}): RentExtra => ({
  ...{ id: 'parking', name: 'Parking', cents: 5_000, from: null, until: null },
  ...over,
});
const off = (over: Partial<RentExtra> = {}) =>
  extra({ id: 'off', name: 'Discount', cents: -20_000, ...over });

/** A year at $1,500, due on the 1st. */
const lease = (over: Partial<RentSchedule> = {}): RentSchedule => ({
  id: 'L1',
  status: 'ACTIVE',
  startDate: d('2026-09-01'),
  endDate: d('2027-08-31'),
  term: 'FIXED',
  monthlyRentCents: 150_000,
  rentDueDay: 1,
  steps: null,
  extras: [],
  lateFeeCents: 7_500,
  graceDays: 5,
  nextStart: null,
  ...over,
});
/** Every charge for rent from one month to another, with its day and its amount. */
const rent = (terms: RentSchedule, first: string, last: string, have: LedgerCharge[] = []) =>
  missingRent(terms, have, first, last).map(({ dueDate, amountCents, coversThrough }) =>
    [
      dueDate.toISOString().slice(5, 10),
      amountCents / 100,
      ...(coversThrough ? [coversThrough.toISOString().slice(5, 10)] : []),
    ].join(' '),
  );
const charged = (terms: RentSchedule, first: string, last: string): LedgerCharge[] =>
  missingRent(terms, [], first, last);
const parts = (terms: RentSchedule, charge: LedgerCharge) =>
  rentParts(terms, charge).map(({ name, cents }) => `${name ?? 'Rent'} ${cents / 100}`);

describe('what is charged with the rent of a month', () => {
  it('is part of that rent, from its first month to its last', () => {
    const terms = lease({
      extras: [extra({ from: '2026-11', until: '2027-01' }), off({ from: '2027-01' })],
    });
    expect(rent(terms, '2026-10', '2027-02')).toEqual([
      '10-01 1500',
      '11-01 1550',
      '12-01 1550',
      '01-01 1350',
      '02-01 1300',
    ]);
    expect(rentOn(terms, d('2026-12-31'))).toBe(155_000);
    expect(rentDueIn(terms, '2027-01')).toBe(135_000);
  });

  it('counts by the month that rent begins in, whatever day it is due on', () => {
    const terms = lease({
      rentDueDay: 15,
      startDate: d('2026-09-10'),
      endDate: d('2027-09-14'),
      extras: [extra({ from: '2026-10' })],
    });
    // The days up to October 14 are still the month that began in September.
    expect(rentOn(terms, d('2026-10-14'))).toBe(150_000);
    expect(rentOn(terms, d('2026-10-15'))).toBe(155_000);
    expect(rent(terms, '2026-09', '2026-11')).toEqual(['09-15 1500', '10-15 1550', '11-15 1550']);
  });

  it('is by the day where the rent is, and nothing is lost in between', () => {
    const terms = lease({
      startDate: d('2026-09-17'),
      endDate: d('2027-03-10'),
      extras: [extra(), off({ cents: -10_001 })],
    });
    const first = missingFirstRent(terms, [])!;
    // 14 of 30 days.
    expect(first.amountCents).toBe(Math.round(((155_000 - 10_001) * 14) / 30));
    const all = [first, ...charged(terms, '2026-10', '2027-03')];
    expect(all.at(-1)).toMatchObject({ coversThrough: d('2027-03-10') });
    for (const charge of all) {
      const sum = rentParts(terms, charge).reduce((total, { cents }) => total + cents, 0);
      expect(sum).toBe(charge.amountCents);
    }
    expect(rentParts(terms, all.at(-1)!)).toEqual([
      { name: null, cents: 48_387 },
      { name: 'Parking', cents: 1_613 },
      { name: 'Discount', cents: -3_226 },
    ]);
  });

  it('goes on with the months where the due day moves', () => {
    const steps = [
      { from: d('2026-09-01'), rentCents: 150_000, dueDay: 1 },
      { from: d('2027-02-01'), rentCents: 150_000, dueDay: 15 },
    ];
    const terms = lease({ steps, extras: [extra({ from: '2027-02' })] });
    expect(dueDateIn(terms, '2027-02')).toEqual(d('2027-02-15'));
    // Half of February is on its own before the first new due day.
    expect(rent(terms, '2027-01', '2027-03')).toEqual([
      '01-01 1500',
      '02-01 700',
      '02-15 1550',
      '03-15 1550',
    ]);
  });

  it('can’t take off more than there is, and a month that costs nothing is settled', () => {
    const free = off({ cents: -150_000, from: '2026-12', until: '2026-12' });
    const terms = lease({ extras: [free] });
    expect(rent(terms, '2026-11', '2027-01')).toEqual(['11-01 1500', '12-01 0', '01-01 1500']);
    // Nobody is asked for it again.
    expect(missingRent(terms, charged(terms, '2026-11', '2027-01'), '2026-11', '2027-01')).toEqual(
      [],
    );
    expect(rentOn({ ...terms, monthlyRentCents: 100_000 }, d('2026-12-01'))).toBe(0);
    // Rent that is nothing by itself has no charge.
    expect(rent(lease({ monthlyRentCents: 0 }), '2026-11', '2027-01')).toEqual([]);
    const december = lease({ monthlyRentCents: 0, extras: [extra({ from: '2026-12' })] });
    expect(rent(december, '2026-11', '2027-01')).toEqual(['12-01 50', '01-01 50']);
  });

  it('is in the rent of the first days, also where all of it is taken off', () => {
    const terms = lease({ startDate: d('2026-09-17'), extras: [extra()] });
    const plan = (extras: RentExtra[], more: { prorateFirstMonth?: boolean } = {}) =>
      planSetupCharges({
        leaseId: 'L1',
        startDate: terms.startDate,
        endDate: terms.endDate,
        fees: {
          ...{ monthlyRentCents: 150_000, extras, rentDueDay: 1 },
          ...{ depositCents: 0, moveInFeeCents: 0, petDepositCents: 0 },
          ...{ prorateFirstMonth: true, ...more },
        },
      }).map(({ amountCents, description }) => [description, amountCents]);
    const key = 'prorated:L1:2026-09-17';
    expect(plan([])).toEqual([[key, 70_000]]);
    expect(plan([extra()])).toEqual([[key, 72_333]]);
    expect(missingFirstRent(terms, [])!.amountCents).toBe(72_333);
    // From October on, it isn't in the days before.
    expect(plan([extra({ from: '2026-10' })])).toEqual([[key, 70_000]]);
    const free = off({ cents: -150_000, until: '2026-09' });
    expect(plan([free])).toEqual([[key, 0]]);
    expect(missingFirstRent({ ...terms, extras: [free] }, [])).toMatchObject({ amountCents: 0 });
    expect(plan([extra()], { prorateFirstMonth: false })).toEqual([]);
  });

  it('says what a charge is made of, unless it is another one by now', () => {
    const terms = lease({ extras: [extra(), off({ from: '2027-01' })] });
    const [december, january] = charged(terms, '2026-12', '2027-01');
    expect(parts(terms, december)).toEqual(['Rent 1500', 'Parking 50']);
    expect(parts(terms, january)).toEqual(['Rent 1500', 'Parking 50', 'Discount -200']);
    // Only rent.
    expect(parts(lease(), december)).toEqual([]);
    // Changed by hand, or cut.
    expect(parts(terms, { ...december, originalCents: 155_000 })).toEqual([]);
    expect(parts(terms, { ...december, amountCents: 120_000 })).toEqual([]);
    // Not from the lease.
    expect(parts(terms, { ...december, description: 'Rent for December' })).toEqual([]);
    expect(parts(terms, { ...december, kind: 'LATE_FEE' })).toEqual([]);
    // Where more is to come off than there is, nobody can say how much of it did.
    const all = lease({ extras: [extra(), off({ cents: -160_000 })] });
    expect(charged(all, '2026-12', '2026-12')).toMatchObject([{ amountCents: 0 }]);
    expect(parts(all, charged(all, '2026-12', '2026-12')[0])).toEqual([]);
  });

  it('is in the most that a month will cost', () => {
    const now = d('2026-10-10');
    expect(highestRent(lease(), now)).toBe(150_000);
    expect(highestRent(lease({ extras: [extra({ from: '2027-03' })] }), now)).toBe(155_000);
    // Over by then, or only until then.
    const over = extra({ from: '2026-09', until: '2026-09' });
    expect(highestRent(lease({ extras: [over] }), now)).toBe(150_000);
    // The discount ends, and the whole rent is back.
    expect(highestRent(lease({ extras: [off({ until: '2026-12' })] }), now)).toBe(150_000);
    expect(highestRent(lease({ extras: [off()] }), now)).toBe(130_000);
    const steps = [
      { from: d('2026-09-01'), rentCents: 150_000, dueDay: 1 },
      { from: d('2027-01-01'), rentCents: 170_000, dueDay: 1 },
    ];
    const later = [extra({ until: '2026-12' }), off({ from: '2027-01', until: '2027-02' })];
    expect(highestRent(lease({ steps, extras: later }), now)).toBe(170_000);
  });

  it('reads what a lease keeps, and keeps what it reads', () => {
    const all = [extra({ from: '2026-11' }), off({ cents: -12_345, until: '2027-01' })];
    const stored = storedExtras(all);
    expect(stored).toEqual([
      { id: 'parking', name: 'Parking', amount: '50.00', from: '2026-11', until: null },
      { id: 'off', name: 'Discount', amount: '-123.45', from: null, until: '2027-01' },
    ]);
    expect(readExtras(JSON.parse(JSON.stringify(stored)))).toEqual(all);
    expect(storedExtras([])).toBeNull();
    expect(readExtras(null)).toEqual([]);
    const columns = { monthlyRent: '1500.00', rentDueDay: 1, rentSteps: null, rentExtras: stored };
    expect(rentTerms(columns)).toEqual({
      ...{ monthlyRentCents: 150_000, rentDueDay: 1, steps: null },
      extras: all,
    });
  });
});

describe('a late fee', () => {
  /** New York takes at most 5% of a month’s rent, or $50. */
  const terms = (over: Partial<RentSchedule> = {}): FeeLease & RentSchedule => ({
    ...lease({ monthlyRentCents: 60_000, lateFeeCents: 20_000, ...over }),
    state: 'NY',
  });
  const january = (fee: RentSchedule) => ({
    ...charged(fee, '2027-01', '2027-01')[0],
    ...{ id: 'c', createdAt: d('2026-12-30'), automatic: false },
  });
  const fees = (fee: FeeLease & RentSchedule) => {
    const charge = january(fee);
    const now = d('2027-01-12');
    const byHand = assessLateFee(fee, '2027-01', [charge], [], now);
    const ahead = feeAhead(fee, computeBalance([charge], []).allocations[0]);
    const added = feesToAdd(fee, [charge], [], { since: d('2026-12-01'), now });
    return [
      byHand.eligible ? byHand.fee.amountCents : byHand.reason,
      ahead?.cents,
      ...added.map(({ amountCents }) => amountCents),
    ];
  };

  it('is for the rent alone, not for what comes with it', () => {
    expect(fees(terms())).toEqual([3_000, 3_000, 3_000]);
    const parked = terms({ extras: [extra({ cents: 40_000 })] });
    expect(fees(parked)).toEqual([3_000, 3_000, 3_000]);
    // Nor where the law counts what is still open.
    expect(fees({ ...parked, state: 'MD' })).toEqual([3_000, 3_000, 3_000]);
  });

  it('goes down with a discount', () => {
    expect(fees(terms({ extras: [off()] }))).toEqual([2_000, 2_000, 2_000]);
  });
});

describe('an extra on a lease and on those that renew it', () => {
  const parking = extra({ from: '2027-02' });

  it('counts from the start of a lease that begins later', () => {
    const next = lease({ startDate: d('2027-09-01'), endDate: d('2028-08-31') });
    expect(keptOn(lease(), parking)).toEqual(parking);
    expect(keptOn(next, parking)).toEqual({ ...parking, from: null });
    expect(keptOn(next, { ...parking, until: '2027-08' })).toBeNull();
    expect(keptOn(next, { ...parking, until: '2027-09' })).toEqual({
      ...parking,
      ...{ from: null, until: '2027-09' },
    });
    // The month that a lease begins in counts as its start.
    expect(keptOn(lease(), { ...parking, from: '2026-09' })!.from).toBeNull();
    const mid = lease({ startDate: d('2027-09-10'), rentDueDay: 15 });
    expect(keptOn(mid, { ...parking, until: '2027-08' })).toEqual({
      ...parking,
      ...{ from: null, until: '2027-08' },
    });
  });

  it('takes the place of the one it was, unless that is another one here', () => {
    const terms = lease({ extras: [parking, off()] });
    const [until, since] = [{ ...parking, until: '2027-04' }, extra({ id: 'b', from: '2027-05' })];
    expect(withParts(terms, parking, [until, since])).toEqual([until, since, off()]);
    expect(withParts(terms, parking, [])).toEqual([off()]);
    expect(withParts(terms, null, [since])).toEqual([parking, off(), since]);
    // It costs something else on this lease, or it was taken off it.
    expect(
      withParts({ ...terms, extras: [extra({ from: '2027-02', cents: 1 })] }, parking, []),
    ).toBe(null);
    expect(withParts(lease(), parking, [since])).toBeNull();
    // On a renewal it began with the lease.
    const next = lease({
      ...{ startDate: d('2027-09-01'), endDate: d('2028-08-31') },
      extras: [{ ...parking, from: null }],
    });
    expect(withParts(next, parking, [until, since])).toEqual([{ ...since, from: null }]);
    // One that was over by then was never there, and one that begins later comes.
    const old = { ...parking, until: '2027-08' };
    expect(withParts({ ...next, extras: [] }, old, [{ ...parking, from: '2027-11' }])).toEqual([
      { ...parking, from: '2027-11' },
    ]);
    // The lease begins later by now than when it was added.
    const moved = lease({ startDate: d('2027-03-01'), extras: [parking] });
    expect(withParts(moved, parking, [])).toEqual([]);
  });

  it('goes on with the next lease, beside what that one has', () => {
    const next = lease({
      ...{ startDate: d('2027-09-01'), endDate: d('2028-08-31') },
      extras: [extra({ id: 'pets', name: 'Pet rent' }), extra({ id: 'off', cents: -1 })],
    });
    expect(goingOn(next, [parking, off(), extra({ id: 'old', until: '2027-08' })])).toEqual([
      { ...parking, from: null },
      ...next.extras,
    ]);
    expect(goingOn(lease(), [])).toEqual([]);
  });

  it('knows since when a month costs something else', () => {
    const terms = lease({ extras: [parking] });
    const since = (extras: RentExtra[], from = terms) => changedSince(from, extras);
    expect(since([parking])).toBeUndefined();
    // Only its name.
    expect(since([{ ...parking, name: 'Garage' }])).toBeUndefined();
    expect(since([])).toEqual(d('2027-02-01'));
    expect(since([{ ...parking, from: null }])).toBeNull();
    expect(since([{ ...parking, until: '2027-04' }])).toEqual(d('2027-05-01'));
    expect(since([{ ...parking, from: '2027-03' }])).toEqual(d('2027-02-01'));
    // Two that come to nothing change nothing.
    expect(
      since([parking, off({ from: '2026-11' }), extra({ id: 'c', cents: 20_000 })]),
    ).toBeNull();
    expect(since([parking, off(), extra({ id: 'c', cents: 20_000, until: '2026-12' })])).toEqual(
      d('2027-01-01'),
    );
    const fifteenth = lease({ rentDueDay: 15, extras: [] });
    expect(since([parking], fifteenth)).toEqual(d('2027-02-15'));
  });

  it('knows what is left of the rent in its months', () => {
    const steps = [
      { from: d('2026-09-01'), rentCents: 150_000, dueDay: 1 },
      { from: d('2027-03-01'), rentCents: 90_000, dueDay: 1 },
    ];
    const left = (extras: RentExtra[]) => leftWith(lease({ steps, extras }), 'off');
    expect(left([off({ until: '2027-02' })])).toBe(130_000);
    expect(left([off()])).toBe(70_000);
    expect(left([off({ cents: -100_000 })])).toBe(-10_000);
    expect(left([off({ cents: -100_000 }), extra({ cents: 30_000 })])).toBe(20_000);
    // Something else ends before it does.
    expect(left([off({ cents: -100_000 }), extra({ cents: 30_000, until: '2027-05' })])).toBe(
      -10_000,
    );
    expect(left([off({ cents: -160_000, from: '2026-10', until: '2026-10' })])).toBe(-10_000);
    expect(left([extra()])).toBe(0);
  });
});

describe('extras that a browser sends', () => {
  it('are taken as they are, as far as they make sense', () => {
    const [parking, discount] = [extra({ from: '2026-10' }), off({ until: '2026-12' })];
    expect(extrasFrom([parking, discount])).toEqual([parking, discount]);
    expect(extrasFrom([{ ...parking, name: '  Garage  ', more: 'x' }])).toEqual([
      { ...parking, name: 'Garage' },
    ]);
    for (const nothing of [undefined, null, '', 'x', {}, 7])
      expect(extrasFrom(nothing)).toEqual([]);
  });

  it('are left out where something is wrong with them', () => {
    const wrong = [
      ...[null, 'x', { ...extra(), id: '' }, { ...extra(), id: 'x'.repeat(101) }, { id: 'a' }],
      ...[0, 50.5, '5000', 9_999_999_999 + 1, -9_999_999_999 - 1, Number.NaN].map((cents) => ({
        ...{ ...extra(), cents },
      })),
      ...['', '   ', 5, undefined].map((name) => ({ ...extra(), name })),
    ];
    expect(extrasFrom(wrong)).toEqual([]);
    // The first of two with one id is the one.
    expect(extrasFrom([extra(), extra({ name: 'Garage' })])).toEqual([extra()]);
    // A month that is none is as good as none.
    expect(extrasFrom([{ ...extra(), from: '2026-13', until: 'June' }])).toEqual([extra()]);
    expect(extrasFrom([extra({ name: 'x'.repeat(120) })])[0].name).toHaveLength(100);
    const many = Array.from({ length: 120 }, (_, index) => extra({ id: `x${index}` }));
    expect(extrasFrom(many)).toHaveLength(100);
  });
});

describe('the months to choose from', () => {
  const now = d('2026-12-29');
  const months = (terms: RentSchedule, first?: string, last?: string) =>
    monthsToChoose(terms, first ? charged(terms, first, last!) : [], now);
  const keys = ({ months: all }: ReturnType<typeof months>) =>
    [all[0], all.at(-1)!].map(({ month, from, until }) => `${month} ${from} ${until}`);

  it('are those since the first that was charged, while the lease runs', () => {
    const own = months(lease(), '2026-09', '2026-12');
    expect(keys(own)).toEqual(['2026-09 2026-09-01 2026-09-30', '2027-08 2027-08-01 2027-08-31']);
    expect(own.months).toHaveLength(12);
    expect(own).toMatchObject({ first: '2026-09', usual: '2027-01' });
    // The app charges it only since November.
    expect(keys(months(lease(), '2026-11', '2026-12'))[0]).toBe('2026-11 2026-11-01 2026-11-30');
  });

  it('go two years ahead where nothing ends it', () => {
    const own = months(lease({ term: 'FIXED_THEN_MONTHLY' }), '2026-09', '2026-12');
    expect(own.months.at(-1)).toMatchObject({ month: '2028-12' });
    // Another lease takes over in July.
    const next = lease({ term: 'FIXED_THEN_MONTHLY', nextStart: d('2027-10-01') });
    expect(months(next, '2026-09', '2026-12').months.at(-1)).toEqual({
      ...{ month: '2027-09', from: '2027-09-01', until: '2027-09-30' },
    });
  });

  it('begin and end with the days of the lease', () => {
    const own = months(
      lease({ startDate: d('2026-09-10'), endDate: d('2027-03-20'), rentDueDay: 15 }),
      '2026-09',
      '2026-12',
    );
    expect(own.months.map(({ from, until }) => `${from} ${until}`)).toEqual([
      '2026-09-10 2026-09-14',
      '2026-09-15 2026-10-14',
      '2026-10-15 2026-11-14',
      '2026-11-15 2026-12-14',
      '2026-12-15 2027-01-14',
      '2027-01-15 2027-02-14',
      '2027-02-15 2027-03-14',
      '2027-03-15 2027-03-20',
    ]);
    expect(own).toMatchObject({ first: '2026-08', usual: '2027-01' });
  });

  it('are meant from the start before a lease begins', () => {
    const own = months(lease({ startDate: d('2027-02-01'), endDate: d('2028-01-31') }));
    expect(own).toMatchObject({ first: '2027-02', usual: null });
    expect(own.months[0]).toMatchObject({ month: '2027-02', from: '2027-02-01' });
    expect(own.months).toHaveLength(12);
  });

  it('say which one is whole, where a lease that hasn’t begun starts with less than that', () => {
    const later = { startDate: d('2027-01-20'), endDate: d('2028-01-19') };
    expect(months(lease(later))).toMatchObject({ first: '2027-01', usual: null, whole: '2027-02' });
    // Due that day, it begins with one.
    expect(months(lease({ ...later, rentDueDay: 20 }))).toMatchObject({
      ...{ first: '2027-01', usual: null, whole: null },
    });
    // There is no other than these days.
    const short = months(lease({ ...later, endDate: d('2027-01-31') }));
    expect(short.months.map(({ month }) => month)).toEqual(['2027-01']);
    expect(short.whole).toBeNull();
    // Once it runs, the next that nobody was charged for is whole anyway.
    const running = lease({ startDate: d('2026-12-20'), endDate: d('2027-12-19') });
    expect(months(running, '2026-12', '2026-12')).toMatchObject({ usual: '2027-01', whole: null });
  });

  it('are only those that rent is charged for, where the first days are free', () => {
    const free = { prorateFirstMonth: false };
    const later = { startDate: d('2027-01-20'), endDate: d('2028-01-19'), ...free };
    const own = months(lease(later));
    expect(own.months[0]).toMatchObject({ month: '2027-02', from: '2027-02-01' });
    expect(own).toMatchObject({ first: '2027-01', whole: '2027-02' });
    expect(firstCharged(lease(later))).toBe('2027-02');
    expect(firstCharged(lease({ ...later, prorateFirstMonth: true }))).toBe('2027-01');
    expect(firstCharged(lease({ ...later, rentDueDay: 20 }))).toBe('2027-01');
    // In those days, the next is the first.
    const running = lease({ startDate: d('2026-12-20'), endDate: d('2027-12-19'), ...free });
    expect(months(running)).toMatchObject({ usual: '2027-01' });
    expect(months(running).months[0]).toMatchObject({ month: '2027-01' });
    // Or the app charges it from a later one on.
    const march = months(lease({ chargedFrom: d('2027-03-01') }));
    expect(march).toMatchObject({ first: '2026-09', usual: '2027-03' });
    expect(march.months[0]).toMatchObject({ month: '2027-03' });
  });

  it('leave the first one to the start, also where its due day moves', () => {
    const steps = [
      { from: d('2026-12-20'), rentCents: 150_000, dueDay: 1 },
      { from: d('2026-12-25'), rentCents: 150_000, dueDay: 25 },
    ];
    const terms = lease({ startDate: d('2026-12-20'), steps });
    expect(monthsToChoose(terms, [], d('2026-12-22'))).toMatchObject({
      ...{ first: '2026-12', usual: null },
    });
  });

  it('end with the lease, unless that goes on', () => {
    const last = (over: Partial<RentSchedule>, month = '2027-08') =>
      lastDayOf(lease({ endDate: d('2027-08-20'), ...over }), month)
        .toISOString()
        .slice(0, 10);
    expect(last({})).toBe('2027-08-20');
    expect(last({}, '2027-07')).toBe('2027-07-31');
    expect(last({ term: 'FIXED_THEN_MONTHLY' })).toBe('2027-08-31');
    // A month after it has the days that a month has.
    expect(last({}, '2027-10')).toBe('2027-10-31');
  });

  it('are the last one where every month was charged', () => {
    const terms = lease({ endDate: d('2026-12-31') });
    expect(months(terms, '2026-09', '2026-12')).toMatchObject({ usual: '2026-12' });
    // One month in all: that is the start.
    const one = lease({ startDate: d('2026-12-01'), endDate: d('2026-12-31') });
    expect(months(one, '2026-12', '2026-12')).toMatchObject({
      months: [{ month: '2026-12', from: '2026-12-01', until: '2026-12-31' }],
      usual: null,
    });
  });
});

describe('what a page says about them', () => {
  const now = d('2026-12-29');

  it('is since when they count, and whether they do by now', () => {
    const own = lease({
      extras: [
        off({ from: '2027-01', until: '2027-01' }),
        extra({ until: '2026-10' }),
        extra({ id: 'pets', from: '2026-12', until: '2027-05' }),
        extra({ id: 'storage', from: '2026-09' }),
      ],
    });
    const views = extraViews(own, charged(own, '2026-09', '2026-12'), now);
    expect(
      views.map(({ id, starts, ends, state, halfway }) =>
        [id, starts, ends, state, halfway].join(' '),
      ),
    ).toEqual([
      'parking  2026-10-31 over true',
      'pets 2026-12-01 2027-05-31 now true',
      'storage   now true',
      'off 2027-01-01 2027-01-31 coming false',
    ]);
    expect(views[0].was).toBe(extraStamp(own.extras[1]));
    expect(listed(views).map(({ id }) => id)).toEqual(['pets', 'storage', 'off']);
    // Nothing was charged since it was added.
    expect(extraViews(own, [], now).map(({ halfway }) => halfway)).toEqual(Array(4).fill(false));
    // A charge that a manager entered is not the rent of a month.
    const byHand = { ...charged(own, '2026-09', '2026-09')[0], description: 'September' };
    expect(extraViews(own, [byHand], now)[0].halfway).toBe(false);
  });

  it('is not half over where there is only one month of it', () => {
    const halfway = (over: Partial<RentSchedule>) => {
      const own = lease(over);
      return extraViews(own, charged(own, '2026-09', '2026-12'), now).map((one) => one.halfway);
    };
    const [first, second] = [
      off({ until: '2026-09' }),
      extra({ from: '2026-12', until: '2026-12' }),
    ];
    expect(halfway({ extras: [second, first] })).toEqual([false, false]);
    expect(halfway({ extras: [off({ until: '2026-10' })] })).toEqual([true]);
    // It has no end of its own, but the lease has.
    const december = { extras: [extra({ from: '2026-12' })] };
    expect(halfway(december)).toEqual([true]);
    expect(halfway({ ...december, endDate: d('2026-12-20') })).toEqual([false]);
    const goesOn = { ...december, endDate: d('2026-10-31'), term: 'MONTHLY' } as const;
    expect(halfway(goesOn)).toEqual([true]);
    expect(halfway({ ...goesOn, nextStart: d('2027-01-01') })).toEqual([false]);
  });

  it('is what counted in the end once the lease is over, and at first before it begins', () => {
    const extras = [extra({ until: '2026-10' }), off({ from: '2026-11' })];
    const states = (terms: RentSchedule) => extraViews(terms, [], now).map(({ state }) => state);
    expect(states(lease({ extras }))).toEqual(['over', 'now']);
    expect(states(lease({ extras, endDate: d('2026-10-31'), status: 'ENDED' }))).toEqual([
      'now',
      'coming',
    ]);
    const later = { startDate: d('2027-02-01'), endDate: d('2028-01-31') };
    expect(
      states(lease({ ...later, extras: [extra({ until: '2027-02' }), off({ from: '2027-03' })] })),
    ).toEqual(['now', 'coming']);
  });

  it('is what a month costs with all of them, and what it costs next', () => {
    const next = (over: Partial<RentSchedule>, day = now) => {
      const { cents, next: price } = wholeRent(lease(over), day);
      const days = price && [price.from, price.until].map((one) => one && one.toISOString());
      return [cents / 100, price && price.cents / 100, ...(days ?? [])].map((one) =>
        typeof one === 'string' ? one.slice(0, 10) : one,
      );
    };
    expect(next({})).toEqual([1500, null]);
    expect(next({ extras: [extra()] })).toEqual([1550, null]);
    // Until something else counts, whatever it is.
    const extras = [extra({ from: '2027-02' }), off({ until: '2027-03' })];
    expect(next({ extras })).toEqual([1300, 1350, '2027-02-01', '2027-03-31']);
    expect(next({ extras }, d('2027-02-01'))).toEqual([1350, 1550, '2027-04-01', null]);
    // In whatever order they were added.
    const mixed = [extra({ from: '2027-05' }), off({ until: '2027-02' })];
    expect(next({ extras: mixed })).toEqual([1300, 1500, '2027-03-01', '2027-04-30']);
    const steps = [
      { from: d('2026-09-01'), rentCents: 150_000, dueDay: 1 },
      { from: d('2027-02-01'), rentCents: 160_000, dueDay: 1 },
    ];
    expect(next({ steps })).toEqual([1500, 1600, '2027-02-01', null]);
    // Two changes that make up for each other change nothing.
    const even = [extra({ until: '2027-01' }), extra({ id: 'garage', from: '2027-02' })];
    expect(next({ extras: even })).toEqual([1550, null]);
    // Nothing comes after the last day.
    expect(next({ extras: [extra({ from: '2027-09' })] })).toEqual([1500, null]);
    // Before it begins it is what the first month costs, and in the end what the last one did.
    const later = { startDate: d('2027-02-01'), endDate: d('2028-01-31') };
    expect(next({ ...later, extras })).toEqual([1350, 1550, '2027-04-01', null]);
    expect(next({ extras: [off({ from: '2026-11' })], endDate: d('2026-10-31') })).toEqual([
      ...[1500, null],
    ]);
    // Nobody pays less than nothing.
    expect(next({ extras: [off({ cents: -200_000, until: '2027-01' })] })).toEqual([
      ...[0, 1500, '2027-02-01', null],
    ]);
  });

  it('is said in a few words', () => {
    expect(partText({ name: null, cents: 150_000 })).toBe('Rent $1,500.00');
    expect(partText({ name: 'Move-in special', cents: -10_050 })).toBe('Move-in special −$100.50');
    expect(partText({ name: 'Parking', cents: 5_000 }, formatUsd)).toBe('Parking $50');
    const when = (state: 'now' | 'coming' | 'over', starts?: string, ends?: string) =>
      whenText({ state, starts: starts ?? null, ends: ends ?? null });
    expect(when('now')).toBe('');
    expect(when('coming', '2027-02-01')).toBe('From Feb 1, 2027');
    expect(when('coming', '2027-02-01', '2027-03-31')).toBe('From Feb 1, 2027 until Mar 31, 2027');
    // Since when is of no interest once it counts.
    expect(when('now', '2026-09-01', '2027-03-31')).toBe('Until Mar 31, 2027');
    expect(when('now', '2026-09-01')).toBe('');
    expect(when('over', '2026-09-01', '2026-10-31')).toBe('From Sep 1, 2026 until Oct 31, 2026');
  });

  it('can be about a lease that is only written so far', () => {
    const { startDate, endDate, term, monthlyRentCents, rentDueDay } = lease();
    const extras = [extra({ from: '2026-10' }), off({ until: '2026-09' })];
    const paper = onPaper({ startDate, endDate, term, monthlyRentCents, rentDueDay, extras });
    const before = d('2026-08-31');
    expect(wholeRent(paper, before)).toEqual({
      cents: 130_000,
      next: { cents: 155_000, from: d('2026-10-01'), until: null },
    });
    expect(monthsToChoose(paper, [], before)).toMatchObject({ first: '2026-09', usual: null });
    expect(extraViews(paper, [], before).map(({ state }) => state)).toEqual(['coming', 'now']);
  });

  it('knows each of them by its key', () => {
    expect(rentKey('L1', '2026-12')).toBe('rent:L1:2026-12');
    expect(extraStamp(extra())).not.toBe(extraStamp(extra({ name: 'Garage' })));
    expect(extraStamp(extra())).not.toBe(extraStamp(extra({ until: '2027-01' })));
  });
});
