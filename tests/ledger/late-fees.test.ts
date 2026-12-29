import { describe, expect, it } from 'vitest';
import {
  computeBalance,
  lateFeeKey,
  planRentCharges,
  rentKey,
  type LedgerCharge,
  type LedgerPayment,
  type NewCharge,
  type RentSchedule,
} from '@/lib/ledger/core';
import {
  assessLateFee,
  feesToAdd,
  feesToCorrect,
  lateFeeFor,
  type FeeLease,
  type StoredCharge,
} from '@/lib/ledger/late-fees';

/** A day, or a moment of it in UTC. */
const d = (value: string) =>
  new Date(value.length > 10 ? `${value}:00.000Z` : `${value}T00:00:00.000Z`);
const RENT = 185_000;
const FEE = 7_500;
const lease: RentSchedule & FeeLease = {
  id: 'L1',
  startDate: d('2026-01-01'),
  endDate: d('2026-12-31'),
  monthlyRentCents: RENT,
  lateFeeCents: FEE,
  graceDays: 5,
  steps: null,
  extras: [],
  status: 'ACTIVE',
  term: 'FIXED',
  nextStart: null,
  // It has no rules about late fees.
  state: 'FL',
};

describe('a late fee added by hand', () => {
  const asCharge = (charge: NewCharge): LedgerCharge => ({ ...charge });
  const charges = [asCharge(planRentCharges(lease, [], [], d('2026-10-14'))[0])];
  const paid = (amountCents: number): LedgerPayment[] => [
    { leaseId: 'L1', amountCents, status: 'SUCCEEDED', paidAt: d('2026-10-03') },
  ];
  const assess = (
    change: Partial<FeeLease>,
    day: string,
    { all = charges, payments = [] as LedgerPayment[], month = '2026-10' } = {},
  ) => assessLateFee({ ...lease, ...change }, month, all, payments, d(day));

  it('is refused during the grace period', () => {
    expect(assess({}, '2026-10-06')).toEqual({ eligible: false, reason: 'in-grace' });
    expect(assess({ graceDays: 15 }, '2026-10-14').eligible).toBe(false);
    expect(assess({ graceDays: 0 }, '2026-10-02').eligible).toBe(true);
    // Connecticut gives nine days, whatever the lease says.
    expect(assess({ state: 'CT' }, '2026-10-10')).toEqual({
      eligible: false,
      reason: 'in-grace',
    });
    expect(assess({ state: 'CT' }, '2026-10-11').eligible).toBe(true);
  });

  it('is what the lease asks for, once a month', () => {
    const first = assess({}, '2026-10-14');
    expect(first).toEqual({
      eligible: true,
      fee: {
        leaseId: 'L1',
        kind: 'LATE_FEE',
        amountCents: FEE,
        dueDate: d('2026-10-14'),
        description: 'late-fee:L1:2026-10',
      },
    });
    if (!first.eligible) return;
    const all = [...charges, asCharge(first.fee)];
    expect(computeBalance(all, paid(RENT)).outstandingCents).toBe(FEE);
    expect(assess({}, '2026-10-20', { all })).toEqual({
      eligible: false,
      reason: 'already-applied',
    });
  });

  it('is no more than the state allows', () => {
    // A tenth of one month's rent in Texas; in Virginia, of what is unpaid.
    const fee = (state: string, payments: LedgerPayment[]) =>
      assess({ state, lateFeeCents: 20_000 }, '2026-10-14', { payments });
    expect(fee('TX', paid(100_000))).toMatchObject({ fee: { amountCents: 18_500 } });
    expect(fee('VA', paid(100_000))).toMatchObject({ fee: { amountCents: 8_500 } });
    expect(fee('VA', [])).toMatchObject({ fee: { amountCents: 18_500 } });
  });

  it('needs rent that is unpaid, and a lease that asks for one', () => {
    expect(assess({}, '2026-10-14', { payments: paid(RENT) })).toEqual({
      eligible: false,
      reason: 'paid',
    });
    expect(assess({}, '2026-10-14', { payments: paid(100_000) }).eligible).toBe(true);
    expect(assess({ lateFeeCents: 0 }, '2026-10-14')).toEqual({
      eligible: false,
      reason: 'no-fee',
    });
    expect(assess({}, '2026-10-14', { month: '2026-09' })).toEqual({
      eligible: false,
      reason: 'no-rent-charge',
    });
  });
});

describe('what a state allows', () => {
  const most = (state: string, rent: number, unpaid = rent) =>
    lateFeeFor({ state, lateFeeCents: 100_000 }, rent * 100, unpaid * 100) / 100;

  it('is a share of the rent, a flat amount, or both', () => {
    expect(most('ME', 1850)).toBe(74);
    expect(most('NY', 1850)).toBe(50);
    expect(most('NY', 800)).toBe(40);
    expect(most('IA', 700)).toBe(60);
    expect(most('IA', 701)).toBe(100);
    expect(most('UT', 600)).toBe(75);
    expect(most('FL', 1850)).toBe(1000);
  });

  it('is a share of what is unpaid in seven of them', () => {
    const half = (state: string) => most(state, 2000, 1000);
    expect(['MD', 'MN', 'HI', 'TN', 'VA'].map(half)).toEqual([50, 80, 80, 100, 100]);
    // The higher of $50 and that share in Colorado, the lower of the two in Connecticut.
    expect([most('CO', 2000), half('CO'), most('CO', 2000, 300)]).toEqual([100, 50, 50]);
    expect([most('CT', 2000), most('CT', 2000, 300)]).toEqual([50, 15]);
    // Of the whole rent in the others.
    expect(['DC', 'DE', 'ME', 'NV', 'NM', 'TX'].map(half)).toEqual([100, 100, 80, 100, 100, 200]);
  });
});

describe('a late fee the app adds', () => {
  let ids = 0;
  const charge = (
    kind: LedgerCharge['kind'],
    amountCents: number,
    dueDate: string,
    more: Partial<StoredCharge> = {},
  ): StoredCharge => ({
    id: `c${ids++}`,
    leaseId: 'L1',
    kind,
    amountCents,
    dueDate: d(dueDate),
    description: kind === 'RENT' ? rentKey('L1', dueDate.slice(0, 7)) : `${kind} ${dueDate}`,
    createdAt: d(`${dueDate.slice(0, 7)}-01`),
    automatic: false,
    ...more,
  });
  const [september, october, november] = ['2026-09-01', '2026-10-01', '2026-11-01'].map((due) =>
    charge('RENT', RENT, due),
  );
  /** Written down by the manager, with a date. */
  const pay = (
    amountCents: number,
    day: string,
    more: Partial<LedgerPayment> = {},
  ): LedgerPayment => ({
    id: `p${ids++}`,
    leaseId: 'L1',
    amountCents,
    status: 'SUCCEEDED',
    paidAt: d(day),
    createdAt: d(day),
    providerReference: `manual:L1:${ids}`,
    ...more,
  });
  /** Paid in the app, at a moment. */
  const online = (amountCents: number, sent: string, more: Partial<LedgerPayment> = {}) =>
    pay(amountCents, sent, { providerReference: `pi_${ids}`, ...more });
  const since = d('2026-01-01');
  const added = (
    charges: StoredCharge[],
    payments: LedgerPayment[],
    now = '2026-11-07T12:30',
    change: Partial<FeeLease> & { since?: Date } = {},
  ) => feesToAdd({ ...lease, ...change }, charges, payments, { since, now: d(now), ...change });
  const cents = (...of: Parameters<typeof added>) =>
    added(...of).map(({ amountCents }) => amountCents);
  const inFull = pay(RENT, '2026-10-02');

  it('is there once the last day is over in every state', () => {
    const all = [october, november];
    expect(added(all, [inFull], '2026-11-07T11:59')).toEqual([]);
    expect(added(all, [inFull], '2026-11-07T12:00')).toEqual([
      {
        leaseId: 'L1',
        kind: 'LATE_FEE',
        amountCents: FEE,
        dueDate: d('2026-11-07'),
        description: lateFeeKey('L1', '2026-11'),
      },
    ]);
    // Also some days later, with the date it should have had.
    expect(added(all, [inFull], '2026-11-20T09:00')).toMatchObject([{ dueDate: d('2026-11-07') }]);
    expect(added(all, [inFull], '2026-11-21T12:00')).toEqual([]);
    // The state asks for more days than the lease gives.
    expect(added(all, [inFull], '2026-11-11T11:59', { state: 'CT' })).toEqual([]);
    expect(added(all, [inFull], '2026-11-11T12:00', { state: 'CT' })).toMatchObject([
      { amountCents: 5_000, dueDate: d('2026-11-11') },
    ]);
  });

  it('is only for rent that turned late since the app was told to, and that it had by then', () => {
    const all = [october, november];
    expect(cents(all, [inFull], undefined, { since: d('2026-11-07T11:59') })).toEqual([FEE]);
    expect(cents(all, [inFull], undefined, { since: d('2026-11-07T12:00') })).toEqual([]);
    const entered = { ...november, createdAt: d('2026-11-07T13:00') };
    expect(cents([october, entered], [inFull], '2026-11-08T00:00')).toEqual([]);
    expect(cents(all, [inFull], undefined, { lateFeeCents: 0 })).toEqual([]);
  });

  it('comes once, and never again where a manager let it go', () => {
    const fee = { description: lateFeeKey('L1', '2026-11') };
    const waived = charge('LATE_FEE', 0, '2026-11-07', { ...fee, originalCents: FEE });
    expect(cents([october, november, waived], [inFull])).toEqual([]);
    expect(cents([october, november, { ...waived, amountCents: FEE }], [inFull])).toEqual([]);
  });

  it('is not for rent that was sent by the last day, whenever it arrives', () => {
    const late = (payment: LedgerPayment) => cents([october, november], [inFull, payment]).length;
    expect(late(pay(RENT, '2026-11-06'))).toBe(0);
    expect(late(pay(RENT, '2026-11-07'))).toBe(1);
    // It is still the sixth in Hawaii then.
    expect(late(online(RENT, '2026-11-07T09:55'))).toBe(0);
    expect(late(online(RENT, '2026-11-07T12:00'))).toBe(1);
    // A bank takes some days.
    const sent = { createdAt: d('2026-11-05T18:00') };
    expect(late(online(RENT, '2026-11-10T18:00', sent))).toBe(0);
    expect(late(online(RENT, '2026-11-05', { ...sent, paidAt: null, status: 'PENDING' }))).toBe(0);
    expect(late(online(RENT, '2026-11-05', { ...sent, paidAt: null, status: 'FAILED' }))).toBe(1);
    // A check that is entered on the ninth, with its date.
    expect(late(pay(RENT, '2026-11-04', { createdAt: d('2026-11-09T15:00') }))).toBe(0);
    expect(cents([october, november], [pay(2 * RENT, '2026-10-02')])).toEqual([]);
  });

  it('knows that what went back since was there', () => {
    const back = (refundedAt: string | null, more: Partial<LedgerPayment> = {}) =>
      cents(
        [october, november],
        [
          inFull,
          pay(RENT, '2026-11-02', {
            status: 'REFUNDED',
            refundedAt: refundedAt ? d(refundedAt) : null,
            ...more,
          }),
        ],
      ).length;
    expect(back('2026-11-12')).toBe(0);
    expect(back('2026-11-04')).toBe(1);
    expect(back(null)).toBe(1);
    // Only a part of it went back, as a payment of its own.
    const rest = pay(100_000, '2026-11-02', { id: 'whole' });
    const part = pay(85_000, '2026-11-12', {
      status: 'REFUNDED',
      refundedAt: d('2026-11-12'),
      providerReference: 'refund:whole:key',
    });
    expect(cents([october, november], [inFull, rest, part])).toEqual([]);
    expect(cents([october, november], [inFull, rest])).toEqual([FEE]);
    // So did what was held of it until a deposit was settled.
    const held = { ...part, providerReference: 'deposit:whole:return', depositReturnId: 'return' };
    expect(cents([october, november], [inFull, rest, held])).toEqual([]);
  });

  it('is for part of the rent too, unless no more is missing than the fee', () => {
    const missing = (left: number, change = {}) =>
      cents([october, november], [inFull, pay(RENT - left, '2026-11-03')], undefined, change);
    expect(missing(7_501)).toEqual([FEE]);
    expect(missing(7_500)).toEqual([]);
    expect(missing(1)).toEqual([]);
    // A tenth of what is unpaid.
    expect(missing(30_000, { state: 'VA' })).toEqual([3_000]);
    expect(missing(1_000, { state: 'VA' })).toEqual([100]);
  });

  it('is never there because of an older one', () => {
    const fees = [
      charge('LATE_FEE', FEE, '2026-10-07'),
      charge('LATE_FEE', FEE, '2026-10-08'),
      charge('LATE_FEE', FEE, '2026-10-09'),
    ];
    const all = [october, ...fees, november];
    const first = pay(RENT, '2026-10-10');
    expect(cents(all, [first, pay(RENT, '2026-11-02')])).toEqual([]);
    expect(cents(all, [first, pay(RENT, '2026-10-15')])).toEqual([]);
    // In two parts, the first of them long before: some of it paid for those.
    const parts = [pay(100_000, '2026-10-15'), pay(85_000, '2026-11-02')];
    expect(computeBalance(all, [first, ...parts]).allocations.at(-1)).toMatchObject({
      outstandingCents: 3 * FEE,
    });
    expect(cents(all, [first, ...parts])).toEqual([]);
    expect(cents(all, [first, parts[0], pay(77_000, '2026-11-02')])).toEqual([FEE]);
  });

  it('is not for a month that was paid while a smaller debt is open', () => {
    const short = pay(RENT - 60_000, '2026-10-02');
    const all = [october, november];
    expect(cents(all, [short, pay(RENT, '2026-11-04')])).toEqual([]);
    expect(cents(all, [short, pay(60_000, '2026-11-01'), pay(125_000, '2026-11-05')])).toEqual([]);
    expect(cents(all, [short, pay(RENT, '2026-10-15')])).toEqual([]);
    expect(cents(all, [short, pay(125_000, '2026-11-04')])).toEqual([FEE]);
    // Behind by a month or more, it is.
    expect(cents(all, [pay(RENT, '2026-11-04')])).toEqual([FEE]);
    expect(cents(all, [pay(200_000, '2026-11-04')])).toEqual([FEE]);
    expect(cents([september, ...all], [short, pay(RENT, '2026-11-04')])).toEqual([FEE]);
  });

  it('counts only what was charged when the rent was due', () => {
    // Rent that was entered or raised later doesn't make a payment too small.
    const earlier = charge('RENT', RENT, '2026-08-01', { createdAt: d('2026-11-09') });
    const paid = [inFull, pay(RENT, '2026-11-03')];
    const now = '2026-11-10T00:00';
    expect(cents([earlier, october, november], paid, now)).toEqual([]);
    const raised = { ...november, amountCents: RENT + 20_000, originalCents: RENT };
    expect(cents([october, raised], paid, now)).toEqual([]);
    // A deposit takes its share of what came in before that.
    const deposit = charge('DEPOSIT', RENT, '2026-10-01');
    expect(cents([deposit, october, november], [pay(2 * RENT, '2026-10-01')])).toEqual([FEE]);
  });

  it('is never for somebody who pays each month in time, whatever was open before', () => {
    let seed = 11;
    const upTo = (count: number) => (seed = (seed * 48_271) % 2_147_483_647) % count;
    const day = (month: number, date: number) => new Date(Date.UTC(2026, month, date));
    let old = 0;
    for (let round = 0; round < 400; round++) {
      const charges: StoredCharge[] = [];
      const payments: LedgerPayment[] = [];
      const send = (amountCents: number, paidAt: Date) =>
        payments.push(pay(amountCents, '2026-01-01', { paidAt, createdAt: paidAt }));
      const rent = (month: number) => `2026-${String(month + 1).padStart(2, '0')}-01`;
      // Half a year with debts and fees, less than a month's rent behind in all.
      for (let month = 0; month < 6; month++) {
        charges.push(charge('RENT', RENT, rent(month)));
        if (upTo(2)) charges.push(charge('LATE_FEE', FEE, rent(month).replace('-01', '-07')));
        if (upTo(3) === 0) charges.push(charge('OTHER', 100 * upTo(200), rent(month)));
        send(RENT - (upTo(2) ? 100 * upTo(280) : 0), day(month, 8 + upTo(12)));
      }
      // Then all of it in time: at once or in two parts, some days early or on the last one.
      for (let month = 6; month < 12; month++) {
        charges.push(charge('RENT', RENT, rent(month)));
        const first = upTo(3) ? RENT : 100 * (1 + upTo(1849));
        send(first, day(month, upTo(16) - 9));
        if (first < RENT) send(RENT - first, day(month, 1 + upTo(6)));
        const now = new Date(day(month, 7).getTime() + 13 * 3_600_000);
        const fees = feesToAdd(lease, charges, payments, { since, now });
        expect(fees, `round ${round}, month ${month + 1}`).toEqual([]);
        old += computeBalance(charges, payments, now).outstandingCents > 0 ? 1 : 0;
      }
    }
    // They still owed something nearly every time.
    expect(old).toBeGreaterThan(2000);
  });

  describe('is taken back', () => {
    const fee = charge('LATE_FEE', FEE, '2026-11-07', {
      description: lateFeeKey('L1', '2026-11'),
      createdAt: d('2026-11-07T12:20'),
      automatic: true,
    });
    const now = (charges: StoredCharge[], payments: LedgerPayment[], change = {}) =>
      feesToCorrect({ ...lease, ...change }, charges, payments).map(
        ({ fee: { id }, amountCents }) => [id === fee.id, amountCents],
      );

    it('when the rent turns out to have been there in time', () => {
      const all = [october, november, fee];
      expect(now(all, [inFull])).toEqual([]);
      expect(now(all, [inFull, pay(RENT, '2026-11-07')])).toEqual([]);
      const check = pay(RENT, '2026-11-04', { createdAt: d('2026-11-09T15:00') });
      expect(now(all, [inFull, check])).toEqual([[true, 0]]);
      // The rent was let go of, or is gone.
      const waived = { ...november, amountCents: 0, originalCents: RENT };
      expect(now([october, waived, fee], [inFull])).toEqual([[true, 0]]);
      expect(now([october, fee], [inFull])).toEqual([[true, 0]]);
    });

    it('in part, where a state allows a share of what was unpaid', () => {
      const all = [october, november, fee];
      const paid = [inFull, pay(155_000, '2026-11-04')];
      expect(now(all, paid)).toEqual([]);
      expect(now(all, paid, { state: 'VA' })).toEqual([[true, 3_000]]);
      // A manager's own amount stays while there was a reason for a fee.
      const lowered = { ...fee, originalCents: 9_000 };
      expect(now([october, november, lowered], paid, { state: 'VA' })).toEqual([]);
    });

    it('by the terms it was added with', () => {
      const all = [october, november, fee];
      const late = [inFull, pay(RENT, '2026-11-08')];
      expect(now(all, late, { graceDays: 10, lateFeeCents: 2_000 })).toEqual([]);
    });

    it('only if the app had added it, and nobody has let it go', () => {
      const paid = [inFull, pay(RENT, '2026-11-04')];
      expect(now([october, november, { ...fee, automatic: false }], paid)).toEqual([]);
      const waived = { ...fee, amountCents: 0, originalCents: FEE };
      expect(now([october, november, waived], paid)).toEqual([]);
    });
  });
});
