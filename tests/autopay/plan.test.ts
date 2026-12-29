import { describe, expect, it } from 'vitest';
import {
  dayEverywhere,
  nextTurn,
  partOf,
  planAutopay,
  takenOn,
  type AutopayRule,
} from '@/lib/autopay/plan';
import {
  planRentCharges,
  readComing,
  type LedgerCharge,
  type LedgerPayment,
  type RentSchedule,
} from '@/lib/ledger/core';

/** A day, or a moment of it in UTC. */
const d = (value: string) =>
  new Date(value.length > 10 ? `${value}:00.000Z` : `${value}T00:00:00.000Z`);
const RENT = 185_000;
const lease: RentSchedule = {
  id: 'L1',
  startDate: d('2026-01-01'),
  endDate: d('2027-12-31'),
  monthlyRentCents: RENT,
  lateFeeCents: 7_500,
  graceDays: 5,
  steps: null,
  extras: [],
  status: 'ACTIVE',
  term: 'FIXED',
  nextStart: null,
};
const all: AutopayRule = {
  id: 'alex',
  tenantId: 'alex',
  since: d('2026-12-20'),
  daysBefore: 0,
  shareCents: null,
  upToCents: RENT,
  done: new Set(),
};
const share = (id: string, shareCents: number, change: Partial<AutopayRule> = {}) => ({
  ...all,
  id,
  tenantId: id,
  shareCents,
  upToCents: shareCents,
  ...change,
});
const now = d('2026-12-20T18:00');
const until = d('2027-01-31');
const paid = (amountCents: number, day: string, change: Partial<LedgerPayment> = {}) => ({
  leaseId: 'L1',
  amountCents,
  status: 'SUCCEEDED' as const,
  paidAt: d(day),
  ...change,
});
/** Rent is on the ledger from December on. */
const december = paid(RENT, '2026-12-02');
const posted = (terms: RentSchedule, payments: LedgerPayment[], day = '2026-12-20') =>
  planRentCharges(terms, [], payments, d(day)).map((charge): LedgerCharge => ({ ...charge }));

function plan(
  rules: AutopayRule[],
  {
    terms = lease,
    payments = [december] as LedgerPayment[],
    charges = posted(terms, payments),
    at = now,
    to = until,
  } = {},
) {
  return planAutopay({ terms, charges, payments }, rules, { now: at, until: to }).map((turn) => ({
    who: turn.tenantId,
    due: turn.dueDate.toISOString().slice(0, 10),
    on: turn.on.toISOString().slice(0, 10),
    cents: turn.cents,
    wanted: turn.wantedCents,
    left: turn.leftCents,
  }));
}
const january = {
  who: 'alex',
  due: '2027-01-01',
  on: '2027-01-01',
  cents: RENT,
  wanted: RENT,
  left: 0,
};

describe('what autopay takes', () => {
  it('is the rent, on the day it is due', () => {
    expect(plan([all])).toEqual([january]);
    expect(plan([all], { to: d('2027-02-01') })).toEqual([
      january,
      { ...january, due: '2027-02-01', on: '2027-02-01' },
    ]);
    expect(plan([])).toEqual([]);
    expect(plan([all], { terms: { ...lease, rentDueDay: 5 } })).toMatchObject([
      { due: '2027-01-05', cents: RENT },
    ]);
  });

  it('can come some days earlier', () => {
    expect(plan([{ ...all, daysBefore: 3 }])).toEqual([{ ...january, on: '2026-12-29' }]);
  });

  it('is what is left of it, with money on its way', () => {
    expect(plan([all], { payments: [december, paid(50_000, '2026-12-19')] })).toEqual([
      { ...january, cents: 135_000, wanted: 135_000 },
    ]);
    const way = paid(RENT, '2026-12-19', { status: 'PENDING', paidAt: null, createdAt: now });
    expect(plan([all], { payments: [december, way] })).toEqual([
      { ...january, cents: 0, wanted: 0 },
    ]);
    const declined = paid(RENT, '2026-12-19', { status: 'FAILED' });
    expect(plan([all], { payments: [december, declined] })).toEqual([january]);
  });

  it('is one month of rent, also where older rent is open', () => {
    // It pays December, and January stays open.
    expect(plan([all], { payments: [], charges: posted(lease, []) })).toEqual([
      { ...january, left: RENT },
    ]);
  });

  it('is not what came due before it was on, by the date anywhere in the country', () => {
    const rule = { ...all, since: d('2027-01-02T09:59') };
    const at = d('2027-01-02T09:59');
    // It is still the first of January in Hawaii.
    expect(plan([rule], { at })).toEqual([january]);
    expect(plan([{ ...all, since: d('2027-01-02T10:00') }], { at })).toEqual([]);
    expect(dayEverywhere(d('2027-01-02T09:59'))).toEqual(d('2027-01-01'));
    expect(dayEverywhere(d('2027-01-02T10:00'))).toEqual(d('2027-01-02'));
  });

  it('is tried once for each due day', () => {
    const done = new Set([d('2027-01-01').getTime()]);
    expect(plan([{ ...all, done }], { to: d('2027-02-01') })).toMatchObject([
      // Nothing was paid for January, so February's money goes there.
      { due: '2027-02-01', cents: RENT, left: RENT },
    ]);
  });

  it('is never more than they agreed to', () => {
    const charges = posted(lease, [december]);
    const terms = { ...lease, monthlyRentCents: 195_000 };
    expect(plan([all], { terms, charges })).toEqual([
      { ...january, cents: RENT, wanted: 195_000, left: 10_000 },
    ]);
  });

  it('is nothing after they leave, and for the days they stay at the end', () => {
    const terms = { ...lease, moveOutDate: d('2026-12-31') };
    expect(plan([all], { terms })).toEqual([]);
    expect(plan([all], { terms: { ...lease, endDate: d('2026-12-31') } })).toEqual([]);
    const half = { ...lease, endDate: d('2027-01-15') };
    expect(plan([all], { terms: half, to: d('2027-03-01') })).toMatchObject([
      { due: '2027-01-01', cents: 89_516, left: 0 },
    ]);
  });

  it('is nothing for a month that the manager let go of', () => {
    const charges = posted(lease, [december], '2027-01-01').map((charge) =>
      charge.dueDate >= d('2027-01-01') ? { ...charge, amountCents: 0 } : charge,
    );
    expect(plan([all], { charges })).toEqual([]);
  });

  it('waits for the last day where they have more time, however early it is as a rule', () => {
    const later = (payBy: string) =>
      posted(lease, [december], '2027-01-01').map((charge) =>
        charge.dueDate >= d('2027-01-01') ? { ...charge, payBy: d(payBy) } : charge,
      );
    const early = { ...all, daysBefore: 5 };
    expect(plan([early], { charges: later('2027-01-15') })).toEqual([
      { ...january, on: '2027-01-15' },
    ]);
    // Weeks after it was due, it is still to be taken.
    const charges = later('2027-02-20');
    const [turn] = planAutopay({ terms: lease, charges, payments: [december] }, [early], {
      ...{ now: d('2027-02-15T18:00'), until: d('2027-02-28') },
    });
    expect(turn).toMatchObject({ dueDate: d('2027-01-01'), by: d('2027-02-20') });
    expect(turn.on).toEqual(d('2027-02-20'));
    // One try for it, as always.
    const done = new Set([d('2027-01-01').getTime()]);
    expect(plan([{ ...early, done }], { charges: later('2027-01-15') })).toEqual([]);
  });

  it('is what a manager made of rent that is still to come', () => {
    const terms = (amount: string | null, payBy: string | null = null) => ({
      ...lease,
      coming: readComing({ 'rent:L1:2027-01': { amount, payBy } }),
    });
    expect(plan([all], { terms: terms('1700.00') })).toEqual([
      { ...january, cents: 170_000, wanted: 170_000 },
    ]);
    expect(plan([all], { terms: terms('0.00') })).toEqual([]);
    expect(plan([all], { terms: terms(null, '2027-01-10') })).toEqual([
      { ...january, on: '2027-01-10' },
    ]);
  });

  it('is paid as rent, so it waits for the due day where a deposit would get it', () => {
    const deposit: LedgerCharge = {
      leaseId: 'L1',
      kind: 'DEPOSIT',
      amountCents: RENT,
      dueDate: d('2026-12-10'),
      description: 'deposit:L1',
    };
    const charges = [...posted(lease, [december]), deposit];
    const rule = { ...all, daysBefore: 5 };
    expect(plan([rule], { charges })).toEqual([january]);
    // Of another amount, it is no question.
    expect(
      plan([rule], { charges: [...charges.slice(0, -1), { ...deposit, amountCents: 90_000 }] }),
    ).toEqual([{ ...january, on: '2026-12-27' }]);
  });
});

describe('roommates', () => {
  it('pay their parts, and one of them the rest', () => {
    expect(plan([all, share('casey', 80_000)])).toEqual([
      { ...january, who: 'casey', cents: 80_000, wanted: 80_000 },
      { ...january, cents: 105_000, wanted: 105_000 },
    ]);
    // Whoever is earlier leaves the others their part.
    expect(plan([{ ...all, daysBefore: 5 }, share('casey', 80_000)])).toEqual([
      { ...january, on: '2026-12-27', cents: 105_000, wanted: 105_000 },
      { ...january, who: 'casey', cents: 80_000, wanted: 80_000 },
    ]);
  });

  it('leave open what their parts don’t cover', () => {
    expect(plan([share('casey', 80_000), share('dana', 90_000)])).toMatchObject([
      { who: 'casey', cents: 80_000, left: 15_000 },
      { who: 'dana', cents: 90_000, left: 15_000 },
    ]);
    expect(plan([share('casey', 100_000), share('dana', 100_000)])).toMatchObject([
      { who: 'casey', cents: 100_000, left: 0 },
      { who: 'dana', cents: 85_000, left: 0 },
    ]);
  });

  it('pay their part of a month that isn’t whole', () => {
    const terms = { ...lease, endDate: d('2027-01-15') };
    const third = share('casey', 61_667);
    const turns = plan([third, { ...third, id: 'dana', tenantId: 'dana' }, all], { terms });
    // Fifteen days of January's thirty-one.
    expect(turns.map(({ cents }) => cents)).toEqual([29_839, 29_839, 29_838]);
    expect(turns[0].left).toBe(0);
    expect(partOf(61_667, RENT, RENT)).toBe(61_667);
    // More than a month's rent is due, but they agreed to their part of a month.
    expect(partOf(61_667, 2 * RENT, RENT)).toBe(61_667);
  });

  it('don’t pay for a part that could not be taken', () => {
    const tried = new Set([d('2027-01-01').getTime()]);
    expect(plan([all, share('casey', 80_000, { done: tried })])).toEqual([
      { ...january, cents: 105_000, wanted: 105_000, left: 80_000 },
    ]);
    // Somebody paid it by hand since then, and some of the rest.
    const payments = [december, paid(80_000, '2026-12-19'), paid(20_000, '2026-12-20')];
    expect(plan([all, share('casey', 80_000, { done: tried })], { payments })).toEqual([
      { ...january, cents: 85_000, wanted: 85_000 },
    ]);
  });

  it('who both pay all of it don’t pay twice', () => {
    expect(plan([all, { ...all, id: 'casey', tenantId: 'casey' }])).toMatchObject([
      { who: 'alex', cents: RENT },
      { who: 'casey', cents: 0, wanted: 0 },
    ]);
  });
});

describe('the next payment', () => {
  const turn = (day: string, cents: number) => ({
    autopayId: 'alex',
    tenantId: 'alex',
    leaseId: 'L1',
    dueDate: d(day),
    by: d(day),
    on: d(day),
    cents,
    wantedCents: cents,
    rentCents: RENT,
    openCents: cents,
    leftCents: 0,
  });

  it('is the first one that takes anything', () => {
    const turns = [turn('2027-02-01', RENT), turn('2026-12-01', 0), turn('2027-01-01', RENT)];
    expect(nextTurn(turns)).toBe(turns[2]);
    expect(nextTurn([turns[1]])).toBeNull();
    expect(nextTurn([])).toBeNull();
  });

  it('is today once its day has come', () => {
    expect(takenOn({ on: d('2027-01-01') }, now)).toEqual(d('2027-01-01'));
    expect(takenOn({ on: d('2026-12-19') }, now)).toEqual(d('2026-12-20'));
  });
});
