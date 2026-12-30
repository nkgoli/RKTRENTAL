import { describe, expect, it } from 'vitest';
import {
  centsToDecimal,
  computeBalance,
  formatUsd,
  isPastGrace,
  owedCents,
  owedCharges,
  planOwnerPayout,
  lateRentCents,
  percentPaid,
  planRefund,
  planRentCharges,
  rentStatus,
  settle,
  takesPayment,
  toCents,
  type RentSchedule,
  type LedgerCharge,
  type LedgerPayment,
  type NewCharge,
  type PaidOut,
} from '../../src/lib/ledger/core';

const d = (value: string) => new Date(`${value}T00:00:00.000Z`);
const lease: RentSchedule = {
  id: 'L1',
  startDate: d('2026-01-01'),
  endDate: d('2026-12-31'),
  monthlyRentCents: 185000,
  lateFeeCents: 7500,
  graceDays: 5,
  steps: null,
  extras: [],
  status: 'ACTIVE',
  term: 'FIXED',
  nextStart: null,
};
const asCharge = (c: NewCharge): LedgerCharge => ({ ...c, amountCents: c.amountCents });
const pay = (
  amountCents: number,
  status: LedgerPayment['status'] = 'SUCCEEDED',
  paidAt = '2026-10-03',
): LedgerPayment => ({ leaseId: 'L1', amountCents, status, paidAt: d(paidAt) });

describe('money', () => {
  it('converts decimals to integer cents without float drift', () => {
    expect(toCents('1850.00')).toBe(185000);
    expect(toCents('0.10')).toBe(10);
    expect(toCents('19.99')).toBe(1999);
    expect(toCents(1850.5)).toBe(185050);
    expect(toCents({ toString: () => '75' })).toBe(7500);
    expect(toCents('1.005')).toBe(101);
    expect(() => toCents('abc')).toThrow('Invalid money');
  });

  it('formats cents for storage and display', () => {
    expect(centsToDecimal(185000)).toBe('1850.00');
    expect(centsToDecimal(5)).toBe('0.05');
    expect(() => centsToDecimal(1.5)).toThrow('whole number of cents');
    expect(formatUsd(185000)).toBe('$1,850');
    expect(formatUsd(185050)).toBe('$1,850.50');
  });
});

describe('monthly rent charges', () => {
  const asOf = d('2026-10-14');

  it('creates the current month once for a lease with no history', () => {
    const planned = planRentCharges(lease, [], [], asOf);
    expect(planned).toEqual([
      {
        leaseId: 'L1',
        kind: 'RENT',
        amountCents: 185000,
        dueDate: d('2026-10-01'),
        description: 'rent:L1:2026-10',
      },
    ]);
  });

  it('is idempotent: planning again after creation yields nothing', () => {
    const first = planRentCharges(lease, [], [], asOf);
    expect(planRentCharges(lease, first.map(asCharge), [], asOf)).toEqual([]);
  });

  it('backfills from the first recorded payment and only fills gaps', () => {
    const payments = [pay(185000, 'SUCCEEDED', '2026-08-03')];
    const months = planRentCharges(lease, [], payments, asOf).map((c) => c.description);
    expect(months).toEqual(['rent:L1:2026-08', 'rent:L1:2026-09', 'rent:L1:2026-10']);
    const existing = [asCharge(planRentCharges(lease, [], payments, asOf)[1])];
    expect(planRentCharges(lease, existing, payments, asOf).map((c) => c.description)).toEqual([
      'rent:L1:2026-08',
      'rent:L1:2026-10',
    ]);
  });

  it('never charges before the lease starts or after it ends', () => {
    const early = { ...lease, startDate: d('2026-10-10') };
    expect(planRentCharges(early, [], [pay(1, 'SUCCEEDED', '2026-05-01')], asOf)).toHaveLength(0);
    const ended = { ...lease, endDate: d('2026-09-30') };
    expect(planRentCharges(ended, [], [], asOf)).toEqual([]);
    expect(planRentCharges({ ...lease, status: 'ENDED' }, [], [], asOf)).toEqual([]);
    expect(planRentCharges({ ...lease, status: 'DRAFT' }, [], [], asOf)).toEqual([]);
  });

  it('rejects non-integer rent', () => {
    expect(() => planRentCharges({ ...lease, monthlyRentCents: 10.5 }, [], [], asOf)).toThrow();
  });
});

describe('balances and payments', () => {
  const rent = (month: string): LedgerCharge => ({
    leaseId: 'L1',
    kind: 'RENT',
    amountCents: 185000,
    dueDate: d(`${month}-01`),
    description: `rent:L1:${month}`,
  });

  it('shows the full rent as owed with no payments', () => {
    const balance = computeBalance([rent('2026-10')], []);
    expect(balance).toMatchObject({ chargedCents: 185000, paidCents: 0, outstandingCents: 185000 });
  });

  it('applies a partial payment and leaves the remainder outstanding', () => {
    const balance = computeBalance([rent('2026-10')], [pay(100000)]);
    expect(balance.outstandingCents).toBe(85000);
    expect(balance.allocations[0]).toMatchObject({ paidCents: 100000, outstandingCents: 85000 });
  });

  it('settles the oldest charge first and carries credit forward', () => {
    const charges = [rent('2026-10'), rent('2026-09')];
    const balance = computeBalance(charges, [pay(200000)]);
    expect(balance.allocations.map((a) => [a.charge.description, a.outstandingCents])).toEqual([
      ['rent:L1:2026-09', 0],
      ['rent:L1:2026-10', 170000],
    ]);
    const over = computeBalance([rent('2026-10')], [pay(200000)]);
    expect(over).toMatchObject({ outstandingCents: 0, creditCents: 15000 });
  });

  it('ignores pending, failed and refunded payments when settling', () => {
    const payments = [pay(185000, 'PENDING'), pay(185000, 'FAILED'), pay(185000, 'REFUNDED')];
    const balance = computeBalance([rent('2026-10')], payments);
    expect(balance.outstandingCents).toBe(185000);
    expect(balance.pendingCents).toBe(185000);
  });

  it('only counts charges due by the as-of date', () => {
    const balance = computeBalance([rent('2026-10'), rent('2026-11')], [], d('2026-10-14'));
    expect(balance.chargedCents).toBe(185000);
  });

  it('settles rent before the late fee on the same day', () => {
    const fee: LedgerCharge = {
      leaseId: 'L1',
      kind: 'LATE_FEE',
      amountCents: 7500,
      dueDate: d('2026-10-01'),
      description: 'late-fee:L1:2026-10',
    };
    const balance = computeBalance([fee, rent('2026-10')], [pay(185000)]);
    expect(balance.allocations.map((a) => [a.charge.kind, a.outstandingCents])).toEqual([
      ['RENT', 0],
      ['LATE_FEE', 7500],
    ]);
  });
});

describe('what a payment pays for', () => {
  type Kind = LedgerCharge['kind'];
  const charge = (kind: Kind, amountCents: number, dueDate: string): LedgerCharge => ({
    leaseId: 'L1',
    kind,
    amountCents,
    dueDate: d(dueDate),
    description: `${kind} ${dueDate}`,
  });
  const october = charge('RENT', 185000, '2026-10-01');
  const fee = charge('LATE_FEE', 7500, '2026-10-07');
  const november = charge('RENT', 185000, '2026-11-01');
  /** What is open on each charge once these were paid: [cents, day]. */
  const open = (charges: LedgerCharge[], paid: [number, string][], asOf?: string) =>
    computeBalance(
      charges,
      paid.map(([cents, day]) => pay(cents, 'SUCCEEDED', day)),
      asOf ? d(asOf) : undefined,
    ).allocations.map(({ outstandingCents }) => outstandingCents);

  it('is rent before anything else, so that an old fee never makes it short', () => {
    const paid: [number, string][] = [
      [185000, '2026-10-09'],
      [185000, '2026-11-01'],
    ];
    expect(open([october, fee, november], paid)).toEqual([0, 7500, 0]);
    // Also where it was paid some days early, and by two people.
    const halves: [number, string][] = [paid[0], [92500, '2026-10-24'], [92500, '2026-10-31']];
    expect(open([october, fee, november], halves)).toEqual([0, 7500, 0]);
  });

  it('is a fee for good once that is paid', () => {
    expect(open([october, fee, november], [[192500, '2026-10-09']])).toEqual([0, 0, 185000]);
    // Exactly the fee, a few days before the next rent.
    const paid: [number, string][] = [
      [185000, '2026-10-09'],
      [7500, '2026-10-29'],
    ];
    expect(open([october, fee, november], paid)).toEqual([0, 0, 185000]);
    expect(open([october, fee, november], [...paid, [100000, '2026-11-01']])).toEqual([
      0, 0, 85000,
    ]);
  });

  it('is a deposit after the rent and before fees', () => {
    const deposit = charge('DEPOSIT', 150000, '2026-10-01');
    const lockout = charge('OTHER', 4000, '2026-10-05');
    const all = [october, deposit, lockout, fee, november];
    expect(open(all, [[200000, '2026-10-02']])).toEqual([0, 135000, 4000, 7500, 185000]);
    const paid: [number, string][] = [
      [200000, '2026-10-02'],
      [185000, '2026-11-01'],
    ];
    expect(open(all, paid)).toEqual([0, 135000, 4000, 7500, 0]);
    expect(open(all, [...paid, [140000, '2026-11-20']])).toEqual([0, 0, 0, 6500, 0]);
  });

  it('is the next rent, however early, where the money is enough for it', () => {
    const first: [number, string] = [185000, '2026-10-02'];
    const all = [october, fee, november];
    expect(open(all, [first, [185000, '2026-10-15']])).toEqual([0, 7500, 0]);
    expect(open(all, [first, [190000, '2026-10-15']])).toEqual([0, 2500, 0]);
    // With less, and more than ten days to go, the fee was meant as well.
    expect(open(all, [first, [184999, '2026-10-15']])).toEqual([0, 0, 7501]);
    // A deposit still comes before it.
    const deposit = charge('DEPOSIT', 150000, '2026-10-01');
    expect(open([...all, deposit], [first, [185000, '2026-10-15']])).toEqual([0, 0, 0, 157500]);
    // What comes due before it is not passed over.
    const pet = charge('DEPOSIT', 30000, '2026-10-20');
    expect(open([...all, pet], [first, [215000, '2026-10-15']])).toEqual([0, 7500, 0, 0]);
    expect(open([...all, pet], [first, [200000, '2026-10-15']])).toEqual([0, 0, 0, 22500]);
  });

  it('is what comes due next with what is left of it', () => {
    const later = charge('LATE_FEE', 7500, '2026-11-20');
    expect(open([october, november, later], [[375000, '2026-10-02']])).toEqual([0, 0, 2500]);
  });

  it('counts what is not due yet only once everything due is paid', () => {
    const paid = [pay(185000, 'SUCCEEDED', '2026-10-09'), pay(185000, 'SUCCEEDED', '2026-10-29')];
    const charges = [october, fee, november];
    const before = computeBalance(charges, paid, d('2026-10-30'));
    expect(before).toMatchObject({ outstandingCents: 0, creditCents: 177500 });
    const shares = [...settle(charges, paid, d('2026-10-30')).values()].map((parts) =>
      parts.map(({ cents }) => cents),
    );
    expect(shares).toEqual([[185000], [7500], [177500]]);
    const after = computeBalance(charges, paid, d('2026-11-01'));
    expect(after.allocations.map(({ outstandingCents }) => outstandingCents)).toEqual([0, 7500, 0]);
  });

  it('adds up to the same whatever it goes to', () => {
    let seed = 7;
    const upTo = (count: number) => (seed = (seed * 48_271) % 2_147_483_647) % count;
    const day = () => new Date(d('2026-01-01').getTime() + upTo(300) * 86_400_000);
    for (let round = 0; round < 300; round++) {
      const charges = Array.from({ length: 1 + upTo(12) }, (_, index): LedgerCharge => ({
        id: `c${index}`,
        leaseId: 'L1',
        kind: (['RENT', 'RENT', 'DEPOSIT', 'LATE_FEE', 'OTHER'] as const)[upTo(5)],
        amountCents: upTo(4) * 5000,
        dueDate: day(),
      }));
      const payments = Array.from({ length: upTo(12) }, (_, index): LedgerPayment => ({
        id: `p${index}`,
        leaseId: 'L1',
        amountCents: (1 + upTo(6)) * 2500,
        status: 'SUCCEEDED',
        paidAt: day(),
      }));
      const asOf = [undefined, day()][upTo(2)];
      const due = charges.filter(({ dueDate }) => !asOf || dueDate <= asOf);
      const [charged, paid] = [due, payments].map((all) =>
        all.reduce((sum, { amountCents }) => sum + amountCents, 0),
      );
      expect(computeBalance(charges, payments, asOf)).toMatchObject({
        outstandingCents: Math.max(0, charged - paid),
        creditCents: Math.max(0, paid - charged),
      });
      for (const [{ amountCents }, parts] of settle(charges, payments, asOf)) {
        const cents = parts.reduce((sum, part) => sum + part.cents, 0);
        expect(cents).toBeLessThanOrEqual(amountCents);
      }
    }
  });
});

describe('grace period', () => {
  it('treats the grace day itself as on time', () => {
    const october = { dueDate: d('2026-10-01') };
    expect(isPastGrace(october, 5, d('2026-10-06'))).toBe(false);
    expect(isPastGrace(october, 5, d('2026-10-07'))).toBe(true);
    expect(isPastGrace(october, 0, d('2026-10-01'))).toBe(false);
  });
});

describe('rent roll status', () => {
  const charges = [asCharge(planRentCharges(lease, [], [], d('2026-10-14'))[0])];
  const base = { lease, month: '2026-10', charges };

  it('is Paid when settled payments cover rent', () => {
    expect(rentStatus({ ...base, payments: [pay(185000)], asOf: d('2026-10-14') }).status).toBe(
      'PAID',
    );
  });

  it('is Pending when an in-flight payment covers the balance', () => {
    expect(
      rentStatus({ ...base, payments: [pay(185000, 'PENDING')], asOf: d('2026-10-14') }).status,
    ).toBe('PENDING');
  });

  it('is Late when unpaid after the grace period, with the amount owed', () => {
    expect(rentStatus({ ...base, payments: [pay(60000)], asOf: d('2026-10-14') })).toMatchObject({
      status: 'LATE',
      outstandingCents: 125000,
    });
  });

  it('is Pending inside the grace period and before the month begins', () => {
    expect(rentStatus({ ...base, payments: [], asOf: d('2026-10-04') }).status).toBe('PENDING');
    expect(
      rentStatus({ ...base, month: '2026-11', payments: [], asOf: d('2026-10-14') }).status,
    ).toBe('PENDING');
  });

  it('is not Late with rent that is on its way, whatever else is open', () => {
    const [september, october] = planRentCharges(
      lease,
      [],
      [pay(1, 'SUCCEEDED', '2026-09-02')],
      d('2026-10-14'),
    ).map(asCharge);
    const status = (open: LedgerCharge[], cents: number, asOf: string) =>
      rentStatus({
        ...base,
        charges: open,
        payments: [pay(cents, 'PENDING')],
        asOf: d(asOf),
      }).status;
    const fee = { ...october, kind: 'LATE_FEE' as const, amountCents: 7500, description: 'fee' };
    expect(status([october, { ...fee, dueDate: d('2026-10-10') }], 185000, '2026-10-14')).toBe(
      'PENDING',
    );
    // October still has its days of grace. After that, only September is on its way.
    expect(status([september, october], 185000, '2026-10-05')).toBe('PENDING');
    expect(status([september, october], 185000, '2026-10-07')).toBe('LATE');
    expect(status([october], 184999, '2026-10-14')).toBe('LATE');
  });

  it('a failed payment leaves rent Late', () => {
    expect(
      rentStatus({ ...base, payments: [pay(185000, 'FAILED')], asOf: d('2026-10-14') }).status,
    ).toBe('LATE');
  });

  it('is Late once the grace period went by and nothing came in', () => {
    const late = rentStatus({ ...base, payments: [], asOf: d('2026-10-07') });
    expect(late).toMatchObject({ status: 'LATE', outstandingCents: 185000 });
  });

  it('stays Late in the first days of a month while the month before is open', () => {
    const two = planRentCharges(lease, [], [pay(1, 'SUCCEEDED', '2026-09-02')], d('2026-10-03'));
    const both = { ...base, charges: two.map(asCharge), asOf: d('2026-10-03') };
    expect(rentStatus({ ...both, payments: [pay(1)] }).status).toBe('LATE');
    // September is paid, and October still has its days of grace.
    expect(rentStatus({ ...both, payments: [pay(185000)] }).status).toBe('PENDING');
  });

  it('stays Paid while the next month’s rent is on the ledger already', () => {
    const next = { ...charges[0], dueDate: d('2026-11-01'), description: 'rent:L1:2026-11' };
    const ahead = { ...base, charges: [...charges, next], payments: [pay(185000)] };
    expect(rentStatus({ ...ahead, asOf: d('2026-10-14') }).status).toBe('PAID');
    expect(rentStatus({ ...ahead, asOf: d('2026-11-20') }).status).toBe('PAID');
    expect(rentStatus({ ...ahead, month: '2026-11', asOf: d('2026-11-20') }).status).toBe('LATE');
  });

  it('is as late as the month before where this month’s rent was let go', () => {
    const [september, october] = planRentCharges(
      lease,
      [],
      [pay(1, 'SUCCEEDED', '2026-09-02')],
      d('2026-10-14'),
    ).map(asCharge);
    const waived = {
      ...base,
      charges: [september, { ...october, amountCents: 0 }],
      asOf: d('2026-10-14'),
    };
    expect(rentStatus({ ...waived, payments: [] })).toEqual({
      status: 'LATE',
      outstandingCents: 0,
    });
    expect(rentStatus({ ...waived, payments: [pay(185000, 'PENDING')] }).status).toBe('PENDING');
    expect(rentStatus({ ...waived, payments: [pay(185000)] }).status).toBe('PAID');
    // A fee that is still open doesn't make the rent late.
    const fee = { ...september, kind: 'LATE_FEE' as const, description: 'late-fee:L1:2026-09' };
    expect(rentStatus({ ...waived, charges: [waived.charges[1], fee], payments: [] }).status).toBe(
      'PAID',
    );
  });
});

describe('late rent', () => {
  it('adds up rent past its grace period and late fees, and nothing else', () => {
    const charge = (
      kind: 'RENT' | 'LATE_FEE' | 'DEPOSIT' | 'OTHER',
      cents: number,
      day: string,
    ) => ({
      leaseId: 'L1',
      kind,
      amountCents: cents,
      dueDate: d(day),
      description: `${kind}:${day}`,
    });
    const { allocations } = computeBalance(
      [
        charge('DEPOSIT', 100000, '2026-08-01'),
        charge('RENT', 185000, '2026-09-01'),
        charge('LATE_FEE', 7500, '2026-09-07'),
        charge('OTHER', 4000, '2026-09-20'),
        charge('RENT', 185000, '2026-10-01'),
      ],
      [pay(100000), pay(35000)],
    );
    expect(lateRentCents(allocations, 5, d('2026-10-03'))).toBe(50000 + 7500);
    expect(lateRentCents(allocations, 5, d('2026-10-07'))).toBe(50000 + 7500 + 185000);
  });
});

describe('percent paid', () => {
  it('says 100 only once nothing is left', () => {
    expect(percentPaid(0, 0)).toBe(0);
    expect(percentPaid(75000, 100000)).toBe(75);
    expect(percentPaid(99990, 100000)).toBe(99);
    expect(percentPaid(100000, 100000)).toBe(100);
  });
});

describe('refunds', () => {
  const payment = { id: 'P1', amountCents: 185000, status: 'SUCCEEDED' as const };

  it('fully refunds by default', () => {
    expect(planRefund(payment, undefined, 'k1')).toEqual({
      kind: 'full',
      paymentId: 'P1',
      refundCents: 185000,
    });
  });

  it('splits a partial refund so received money stays auditable', () => {
    const plan = planRefund(payment, 50000, 'k1');
    expect(plan).toEqual({
      kind: 'partial',
      paymentId: 'P1',
      refundCents: 50000,
      remainingCents: 135000,
      refundReference: 'refund:P1:k1',
    });
    if (plan.kind === 'partial') expect(plan.remainingCents + plan.refundCents).toBe(185000);
  });

  it('is a no-op once refunded and rejects unsettled or oversized refunds', () => {
    expect(planRefund({ ...payment, status: 'REFUNDED' }, undefined, 'k')).toEqual({
      kind: 'noop',
      reason: 'already-refunded',
    });
    expect(() => planRefund({ ...payment, status: 'PENDING' }, undefined, 'k')).toThrow('settled');
    expect(() => planRefund(payment, 185001, 'k')).toThrow('between');
    expect(() => planRefund(payment, 0, 'k')).toThrow('between');
    expect(() => planRefund(payment, 10.5, 'k')).toThrow('whole number');
  });

  it('puts the money back on the balance', () => {
    const charge: LedgerCharge = {
      leaseId: 'L1',
      kind: 'RENT',
      amountCents: 185000,
      dueDate: d('2026-10-01'),
    };
    const after = computeBalance([charge], [pay(135000), pay(50000, 'REFUNDED')]);
    expect(after.outstandingCents).toBe(50000);
  });
});

describe('rent after the end date', () => {
  const over: RentSchedule = { ...lease, startDate: d('2025-07-01'), endDate: d('2026-06-30') };
  const on: RentSchedule = { ...over, term: 'FIXED_THEN_MONTHLY' };
  const asOf = d('2026-10-20');
  /** Every month since the first payment, which is what the ledger starts with. */
  const months = (over: Partial<RentSchedule>, now = asOf, base = on) =>
    planRentCharges({ ...base, ...over }, [], [pay(1000, 'SUCCEEDED', '2026-05-02')], now).map(
      ({ description }) => description.slice(-7),
    );

  it('goes on for as long as the lease does', () => {
    expect(months({ term: 'FIXED' })).toEqual(['2026-05', '2026-06']);
    expect(months({})).toEqual(['2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10']);
    // The end date of a lease without one only closes its first month.
    const monthly = {
      term: 'MONTHLY',
      startDate: d('2026-05-15'),
      endDate: d('2026-05-31'),
    } as const;
    expect(months(monthly)).toEqual(['2026-06', '2026-07', '2026-08', '2026-09', '2026-10']);
    expect(months({ ...monthly, rentDueDay: 20 })[0]).toBe('2026-05');
  });

  it('stops with a move-out, or with the next lease on the home', () => {
    expect(months({ moveOutDate: d('2026-09-14') }).at(-1)).toBe('2026-09');
    // They still live there on the day it is due.
    expect(months({ moveOutDate: d('2026-10-01') }).at(-1)).toBe('2026-10');
    expect(months({ nextStart: d('2026-09-15') }).at(-1)).toBe('2026-09');
    expect(months({ nextStart: d('2026-09-01') }).at(-1)).toBe('2026-08');
    // Neither takes anything off the term itself.
    expect(months({ moveOutDate: d('2026-05-20'), nextStart: d('2026-06-01') })).toEqual([
      '2026-05',
      '2026-06',
    ]);
    expect(months({ status: 'ENDED', moveOutDate: d('2026-09-14') })).toEqual([]);
  });

  it('leaves out the months that nobody is asked to pay', () => {
    expect(months({ monthlyFrom: d('2026-09-01') })).toEqual([
      '2026-05',
      '2026-06',
      '2026-09',
      '2026-10',
    ]);
    // The day that rent is due on decides, whatever day the month starts to count from.
    expect(months({ monthlyFrom: d('2026-09-01'), rentDueDay: 15 })).toEqual([
      '2026-05',
      '2026-06',
      '2026-09',
      '2026-10',
    ]);
  });
});

describe('what is left of a lease that is over', () => {
  const over: RentSchedule = { ...lease, status: 'ENDED', moveOutDate: d('2026-09-12') };
  /** Rent and the deposit are the lease's, and everything else was added by hand. */
  const charge = (kind: LedgerCharge['kind'], cents: number, due: string): LedgerCharge => ({
    leaseId: 'L1',
    kind,
    amountCents: cents,
    dueDate: d(due),
    description:
      kind === 'RENT'
        ? `rent:L1:${due.slice(0, 7)}`
        : kind === 'DEPOSIT'
          ? 'setup:deposit:L1'
          : null,
  });
  const deposit = charge('DEPOSIT', 150000, '2026-01-01');
  const january = charge('RENT', 185000, '2026-01-01');
  const asOf = d('2026-10-20');

  it('is still owed', () => {
    expect(owedCents(over, [deposit, january], [pay(300000)], asOf)).toBe(35000);
    expect(owedCents({ ...over, status: 'TERMINATED' }, [january], [], asOf)).toBe(185000);
  });

  it('leaves out rent for after the last day, but not a fee that was agreed for later', () => {
    const october = charge('RENT', 185000, '2026-10-01');
    const cleaning = charge('OTHER', 9000, '2026-10-01');
    expect(owedCents(over, [october, cleaning], [], asOf)).toBe(9000);
    // The day they moved out is one they lived there.
    const sameDay = { ...over, moveOutDate: d('2026-10-01') };
    expect(owedCents(sameDay, [october], [], asOf)).toBe(185000);
    // A lease that still runs owes it, notice or not.
    expect(owedCents({ ...over, status: 'ACTIVE' }, [october], [], asOf)).toBe(185000);
  });

  it('has everything that was added by hand, whenever that is due', () => {
    const byHand = { ...charge('RENT', 60000, '2026-10-01'), description: 'Stayed two weeks more' };
    expect(owedCents(over, [byHand], [], asOf)).toBe(60000);
    expect(owedCents(over, [{ ...byHand, description: null }], [], asOf)).toBe(60000);
    // What went back when they left was no rent for that.
    const back = pay(60000, 'REFUNDED', '2026-09-20');
    expect(owedCharges(over, [january, byHand], [back])).toEqual([january, byHand]);
    // Also where it is due in a last month that had days left.
    const toTheEnd = { ...over, endDate: d('2026-09-12') };
    const inSeptember = { ...byHand, dueDate: d('2026-09-12') };
    expect(owedCharges(toTheEnd, [inSeptember], [back])).toEqual([inSeptember]);
    // Also on a lease that was withdrawn before it began.
    const start = d('2026-11-01');
    const never = { ...over, startDate: start, endDate: start, moveOutDate: null };
    const fee = charge('OTHER', 9000, '2026-11-01');
    const all = [charge('RENT', 185000, '2026-11-01'), charge('DEPOSIT', 1, '2026-11-01'), fee];
    expect(owedCharges(never, all, [])).toEqual([fee]);
  });

  it('has the rent for as long as it went on', () => {
    const on: RentSchedule = {
      ...over,
      term: 'FIXED_THEN_MONTHLY',
      endDate: d('2026-06-30'),
      moveOutDate: d('2026-09-12'),
    };
    const rents = ['2026-06-01', '2026-09-01', '2026-10-01'].map((due) =>
      charge('RENT', 185000, due),
    );
    expect(owedCents(on, rents, [], asOf)).toBe(370000);
    // One that stopped with its end date is over then, whenever they handed in the keys.
    expect(owedCents({ ...on, term: 'FIXED' }, rents, [], asOf)).toBe(185000);
    // Nobody moved out of one that was renewed, and what it charged was before the renewal began.
    const renewed = { ...on, moveOutDate: null };
    expect(owedCents(renewed, rents, [], asOf)).toBe(555000);
    // What somebody got back meanwhile was no rent for the days after they left.
    const back = pay(20000, 'REFUNDED', '2026-08-12');
    expect(owedCents(renewed, rents, [back], asOf)).toBe(555000);
  });

  it('does not ask for a deposit again that was given back', () => {
    const paid = pay(185000, 'SUCCEEDED', '2026-01-01');
    const back = pay(150000, 'REFUNDED', '2026-09-12');
    expect(owedCharges(over, [january, deposit], [paid, back])).toEqual([
      january,
      { ...deposit, amountCents: 0, returnedCents: 150000 },
    ]);
    expect(owedCents(over, [january, deposit], [paid, back], asOf)).toBe(0);
    // Part of it was kept for a debt.
    const part = pay(100000, 'REFUNDED', '2026-09-12');
    expect(owedCents(over, [january, deposit], [pay(200000), part], asOf)).toBe(35000);
    // More than the deposit was some other payment, and that charge is open again.
    const more = pay(170000, 'REFUNDED', '2026-09-12');
    expect(owedCents(over, [january, deposit], [pay(165000), more], asOf)).toBe(20000);
    // While the lease runs, a refund only undoes a payment.
    expect(owedCents(lease, [january, deposit], [paid, back], asOf)).toBe(150000);
  });

  it('has nothing left of a deposit once it is settled, but what was taken off it', () => {
    const by = { depositReturnId: 'return' };
    const settled = { ...deposit, ...by };
    const september = charge('RENT', 185000, '2026-09-01');
    const paid = pay(185000, 'SUCCEEDED', '2026-09-01');
    const held = { ...pay(150000, 'REFUNDED', '2026-10-05'), ...by };
    // They left on September 12, and none of this is rent that went back.
    expect(owedCharges(over, [settled, september], [paid, held])).toEqual([
      { ...settled, amountCents: 0, returnedCents: 150000 },
      september,
    ]);
    const cleaning = { ...charge('OTHER', 30000, '2026-10-05'), ...by };
    const kept = (cents: number) => ({ ...pay(cents, 'SUCCEEDED', '2026-10-05'), ...by });
    const all = [settled, september, cleaning];
    expect(owedCents(over, all, [paid, held, kept(30000)], asOf)).toBe(0);
    // It took more than was held.
    expect(owedCents(over, all, [paid, kept(20000)], asOf)).toBe(10000);
    // Nobody had ever paid it, and nobody is asked to any more.
    expect(owedCents(over, [settled, september], [paid], asOf)).toBe(0);
    expect(owedCents(over, [deposit, september], [paid], asOf)).toBe(150000);
  });

  it('knows what went back before a deposit was settled from what does later', () => {
    const by = { depositReturnId: 'return' };
    const settled = { ...deposit, ...by };
    const held = { ...pay(100000, 'REFUNDED', '2026-10-05'), ...by, refundedAt: d('2026-10-05') };
    const paid = pay(185000, 'SUCCEEDED', '2026-01-01');
    const back = (cents: number, day: string) => ({
      ...pay(cents, 'REFUNDED', '2026-01-02'),
      refundedAt: d(day),
    });
    const owed = (...payments: LedgerPayment[]) =>
      owedCents(over, [january, settled], [paid, held, ...payments], asOf);
    expect(owed()).toBe(0);
    // A part of it went back on its own already: that was no rent.
    expect(owed(back(50000, '2026-09-20'))).toBe(0);
    // More than the deposit was some other payment.
    expect(owed(back(50000, '2026-09-20'), back(120000, '2026-09-21'))).toBe(0);
    // What goes back later is a payment that was made for something else.
    expect(owedCents(over, [january, settled], [held, back(185000, '2026-10-12')], asOf)).toBe(
      185000,
    );
    // It can be rent for the days after they left. A part of the deposit never is.
    const september = charge('RENT', 185000, '2026-09-01');
    const on: RentSchedule = { ...over, term: 'FIXED_THEN_MONTHLY', endDate: d('2026-06-30') };
    const unpaid = (day: string) =>
      owedCents(on, [settled, september], [held, back(50000, day)], asOf);
    expect(unpaid('2026-09-20')).toBe(185000);
    expect(unpaid('2026-10-12')).toBe(135000);
  });

  it('knows a payment that was made twice from the deposit', () => {
    const owed = (refundedAt: string | null) =>
      owedCents(
        over,
        [january, deposit],
        [
          pay(185000, 'SUCCEEDED', '2026-01-01'),
          {
            ...pay(150000, 'REFUNDED', '2026-01-02'),
            refundedAt: refundedAt ? d(refundedAt) : null,
          },
        ],
        asOf,
      );
    // Given back in March, it was no deposit: that one is still open.
    expect(owed('2026-03-02')).toBe(150000);
    expect(owed('2026-08-12')).toBe(150000);
    // A deposit can go back shortly before they leave on September 12, or long after.
    expect(owed('2026-08-13')).toBe(0);
    expect(owed('2026-10-15')).toBe(0);
    // An old refund doesn't say when it was.
    expect(owed(null)).toBe(0);
  });

  it('is nothing when the lease was withdrawn before it began', () => {
    const start = d('2026-11-01');
    const never = { ...over, startDate: start, endDate: start, moveOutDate: null };
    const later = d('2026-12-01');
    const due = [charge('DEPOSIT', 150000, '2026-11-01'), charge('RENT', 185000, '2026-11-01')];
    expect(owedCents({ ...never, status: 'TERMINATED' }, due, [], later)).toBe(0);
    // A signed lease keeps its dates.
    const signed = { ...never, endDate: d('2027-10-31'), moveOutDate: start };
    expect(owedCents(signed, due, [], later)).toBe(0);
  });

  it('takes payments until it is settled', () => {
    expect(takesPayment('ACTIVE', 0)).toBe(true);
    expect(takesPayment('ENDED', 1)).toBe(true);
    expect(takesPayment('TERMINATED', 0)).toBe(false);
    expect(takesPayment('ENDED', -500)).toBe(false);
    expect(takesPayment('DRAFT', 500)).toBe(false);
  });
});

describe('owner payouts', () => {
  const input = {
    propertyId: 'PR1',
    month: '2026-10',
    payments: [
      pay(185000, 'SUCCEEDED', '2026-10-03'),
      pay(224000, 'SUCCEEDED', '2026-10-05'),
      pay(99999, 'PENDING', '2026-10-05'),
      pay(50000, 'REFUNDED', '2026-10-06'),
      pay(175000, 'SUCCEEDED', '2026-09-28'),
    ],
    payouts: [],
  };
  const payout = (id: string, amountCents: number, keptCents = 0, status = 'paid') => ({
    ...{ id, amountCents },
    ...{ keptCents, status },
  });

  it('pays out settled collections for the month net of refunds', () => {
    expect(planOwnerPayout(input)).toMatchObject({
      collectedCents: 409000,
      paidOutCents: 0,
      readyCents: 409000,
      idempotencyKey: 'payout:PR1:2026-10:to-409000',
    });
  });

  it('has what else came in that month with the rent', () => {
    const plan = planOwnerPayout({ ...input, otherIncomeCents: 24_050 });
    expect(plan).toMatchObject({ collectedCents: 433_050, readyCents: 433_050 });
    // It is other money, so it isn't taken for what was sent before.
    expect(plan.idempotencyKey).toBe('payout:PR1:2026-10:to-433050');
    const nothing = { ...input, payments: [], otherIncomeCents: 24_050 };
    expect(planOwnerPayout({ ...nothing, payouts: [payout('a', 20_000)] }).readyCents).toBe(4_050);
  });

  it('subtracts what was sent or kept already and never goes negative', () => {
    const left = (...payouts: PaidOut[]) => planOwnerPayout({ ...input, payouts }).readyCents;
    expect(left(payout('a', 300000))).toBe(109000);
    expect(left(payout('a', 300000), payout('b', 100000, 5000))).toBe(4000);
    expect(left(payout('a', 0, 409000))).toBe(0);
    expect(left(payout('a', 500000))).toBe(0);
    const both = [payout('a', 300000, 20000), payout('b', 9000, 1000, 'pending')];
    expect(planOwnerPayout({ ...input, payouts: both })).toMatchObject({
      paidOutCents: 309000,
      keptCents: 21000,
      readyCents: 79000,
    });
  });

  it('sends the same money again after a payout that failed or was corrected', () => {
    const plan = (...payouts: PaidOut[]) => planOwnerPayout({ ...input, payouts });
    const failed = plan(payout('a', 409000, 0, 'failed'));
    expect(failed).toMatchObject({ paidOutCents: 0, readyCents: 409000 });
    // A provider answers with what it did the first time as long as the key is the same.
    const keys = [
      plan(),
      failed,
      plan(payout('a', 200000)),
      plan(payout('a', 200000), payout('b', 1000)),
    ].map(({ idempotencyKey }) => idempotencyKey);
    expect(keys).toEqual([
      'payout:PR1:2026-10:to-409000',
      'payout:PR1:2026-10:to-409000:after-a',
      'payout:PR1:2026-10:to-409000:after-a',
      'payout:PR1:2026-10:to-409000:after-b',
    ]);
  });

  it('keeps the same key for unchanged money and a new key when more arrives', () => {
    const a = planOwnerPayout(input);
    expect(planOwnerPayout(input).idempotencyKey).toBe(a.idempotencyKey);
    const more = planOwnerPayout({
      ...input,
      payments: [...input.payments, pay(10000, 'SUCCEEDED', '2026-10-09')],
    });
    expect(more.idempotencyKey).not.toBe(a.idempotencyKey);
  });
});
