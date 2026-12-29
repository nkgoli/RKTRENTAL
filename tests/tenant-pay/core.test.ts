import { describe, expect, it } from 'vitest';
import type { LedgerCharge, LedgerPayment } from '../../src/lib/ledger/core';
import {
  buildAmountDue,
  buildReceipts,
  chargeLabel,
  detailOf,
  lastRentPaid,
  nameOf,
  namesOf,
  validatePayAmount,
} from '../../src/lib/tenant-pay/core';

const d = (value: string) => new Date(`${value}T00:00:00.000Z`);
const charge = (partial: Partial<LedgerCharge>): LedgerCharge => ({
  leaseId: 'lease-1',
  kind: 'RENT',
  amountCents: 185_000,
  dueDate: d('2026-11-01'),
  description: 'rent:lease-1:2026-11',
  ...partial,
});
const payment = (partial: Partial<LedgerPayment>): LedgerPayment => ({
  leaseId: 'lease-1',
  amountCents: 185_000,
  status: 'SUCCEEDED',
  paidAt: d('2026-10-03'),
  ...partial,
});

describe('a payment method', () => {
  it('is called what it is, as far as that is known', () => {
    const names = [
      { type: 'card', funding: 'credit' },
      { type: 'card', funding: 'debit' },
      { type: 'card', funding: 'prepaid' },
      { type: 'card', funding: null },
      { type: 'card', funding: 'toString' },
      { type: 'ach', funding: null },
    ] as const;
    expect(names.map(nameOf)).toEqual([
      'Credit card',
      'Debit card',
      'Prepaid card',
      'Card',
      'Card',
      'Bank transfer (ACH)',
    ]);
  });

  it('goes by its brand and its last digits, as far as they are known', () => {
    expect(detailOf({ brand: 'Visa', last4: '4242' })).toBe('Visa ••••4242');
    expect(detailOf({ brand: null, last4: '6789' })).toBe('••••6789');
    expect(detailOf({ brand: 'Chase', last4: null })).toBe('Chase');
    expect(detailOf({ brand: null, last4: null })).toBe('');
  });
});

describe('amount due from the ledger', () => {
  it('breaks the $1,850 November rent down from charges and settled payments', () => {
    const due = buildAmountDue([charge({})], [payment({ amountCents: 0, status: 'PENDING' })]);
    expect(due.totalDueCents).toBe(185_000);
    expect(due.lines).toHaveLength(1);
    expect(due.lines[0]).toMatchObject({ label: 'November rent', outstandingCents: 185_000 });
    expect(due.billingMonth).toBe('2026-11');
  });

  const charges = [
    charge({}),
    charge({
      kind: 'LATE_FEE',
      amountCents: 7_500,
      dueDate: d('2026-11-06'),
      description: 'late-fee:lease-1:2026-11',
    }),
  ];

  it('applies settled payments oldest first and keeps pending separate', () => {
    const due = buildAmountDue(charges, [
      payment({ amountCents: 100_000 }),
      payment({ amountCents: 50_000, status: 'PENDING' }),
    ]);
    expect(due.paidCents).toBe(100_000);
    expect(due.pendingCents).toBe(50_000);
    expect(due.totalDueCents).toBe(42_500);
    expect(due.dueDate).toEqual(d('2026-11-01'));
    expect(due.lines.map((l) => [l.label, l.outstandingCents])).toEqual([
      ['November rent', 85_000],
      ['Late fee', 7_500],
    ]);
    expect(chargeLabel(charges[1])).toBe('Late fee');
    // With one from another month, each is named after its own.
    const another = { ...charges[1], id: 'later', description: 'late-fee:lease-1:2026-12' };
    expect(buildAmountDue([...charges, another], []).lines.map(({ label }) => label)).toEqual([
      'November rent',
      'November late fee',
      'December late fee',
    ]);
  });

  it('says what a month’s rent is made of, where the lease charges something with it', () => {
    const lease = {
      ...{ startDate: d('2026-02-01'), monthlyRentCents: 185_000, rentDueDay: 1, steps: null },
      extras: [
        { id: 'parking', name: 'Parking', cents: 5_000, from: null, until: null },
        { id: 'off', name: 'Discount', cents: -10_000, from: '2026-11', until: '2026-11' },
      ],
    };
    const november = charge({ amountCents: 180_000 });
    const december = charge({
      ...{ amountCents: 190_000, dueDate: d('2026-12-01') },
      description: 'rent:lease-1:2026-12',
    });
    const due = buildAmountDue([november, charges[1], december], [], lease);
    expect(due.lines.map(({ label, parts }) => [label, parts])).toEqual([
      [
        'November rent',
        [
          { name: null, cents: 185_000 },
          { name: 'Parking', cents: 5_000 },
          { name: 'Discount', cents: -10_000 },
        ],
      ],
      ['Late fee', undefined],
      [
        'December rent',
        [
          { name: null, cents: 185_000 },
          { name: 'Parking', cents: 5_000 },
        ],
      ],
    ]);
    // Somebody wrote down another amount for it: that is made of nothing in particular.
    const changed = charge({ amountCents: 170_000, originalCents: 180_000 });
    expect(buildAmountDue([changed], [], lease).lines[0]).not.toHaveProperty('parts');
    // Without the lease nobody can say.
    expect(buildAmountDue([november], []).lines[0]).not.toHaveProperty('parts');
  });

  it('never asks again for what is on its way', () => {
    const sent = (amountCents: number, status: LedgerPayment['status'] = 'PENDING') => {
      const due = buildAmountDue(charges, [payment({ amountCents, status })]);
      return [due.totalDueCents, due.dueDate, due.billingMonth, due.pendingCents, due.lines.length];
    };
    // The rent is covered, so the fee is the first that is left.
    expect(sent(185_000)).toEqual([7_500, d('2026-11-06'), '2026-11', 185_000, 2]);
    expect(sent(192_500)).toEqual([0, null, null, 192_500, 2]);
    // More than is owed is no reason to ask for less than nothing.
    expect(sent(200_000)).toEqual([0, null, null, 200_000, 2]);
    // It came back, or was given back.
    for (const status of ['FAILED', 'REFUNDED'] as const)
      expect(sent(192_500, status)).toEqual([192_500, d('2026-11-01'), '2026-11', 0, 2]);
  });

  it('is zero when rent is settled', () => {
    const due = buildAmountDue([charge({})], [payment({})]);
    expect(due.totalDueCents).toBe(0);
    expect(due.lines).toEqual([]);
  });
});

describe('pay amount', () => {
  it('requires a positive amount no larger than the amount due', () => {
    expect(validatePayAmount(185_000, 185_000)).toBe(185_000);
    expect(() => validatePayAmount(0, 185_000)).toThrow(/greater than zero/);
    expect(() => validatePayAmount(185_001, 185_000)).toThrow(/more than the amount due/);
    expect(() => validatePayAmount(100, 0)).toThrow(/Nothing is due/);
  });
});

describe('names of charges', () => {
  it('never show the key a charge was made with', () => {
    const named = (kind: LedgerCharge['kind'], description: string | null) =>
      chargeLabel(charge({ kind, description }));
    expect(named('DEPOSIT', 'setup:deposit:lease-1')).toBe('Security deposit');
    expect(named('DEPOSIT', 'setup:pet-deposit:lease-1')).toBe('Pet deposit');
    expect(named('OTHER', 'setup:move-in-fee:lease-1')).toBe('Move-in fee');
    expect(named('OTHER', 'New key')).toBe('New key');
    expect(named('OTHER', null)).toBe('Fee');
  });

  it('read like a sentence, and stop before they get long', () => {
    expect(namesOf(['December rent'])).toBe('December rent');
    expect(namesOf(['December rent', 'Late fee', 'January rent'])).toBe(
      'December rent, late fee, and January rent',
    );
    expect(namesOf(['November rent', 'December rent'])).toBe('November and December rent');
    expect(namesOf(['Prorated June rent', 'July rent'])).toBe('Prorated June rent and July rent');
    expect(namesOf(['December rent', 'Garage rent'])).toBe('December rent and Garage rent');
    expect(namesOf(['November rent', 'November rent', 'HVAC filter'])).toBe(
      'November rent and HVAC filter',
    );
    expect(namesOf(['August rent', 'Late fee', 'September rent', 'October rent'])).toBe(
      'August rent and 3 more',
    );
  });
});

describe('receipts', () => {
  const october = charge({
    id: 'oct',
    dueDate: d('2026-10-01'),
    description: 'rent:lease-1:2026-10',
  });
  const november = charge({ id: 'nov' });

  it('are named after what they paid for, also when that was late', () => {
    const receipts = buildReceipts([
      {
        charges: [october, november],
        payments: [
          payment({ id: 'first', amountCents: 85_000, paidAt: d('2026-10-20') }),
          payment({ id: 'rest', amountCents: 100_000, paidAt: d('2026-11-02') }),
          payment({
            id: 'on-its-way',
            status: 'PENDING',
            paidAt: null,
            createdAt: d('2026-11-03'),
          }),
        ],
      },
    ]);
    expect(receipts.map((r) => [r.paymentId, r.label, r.statusLabel])).toEqual([
      ['on-its-way', 'November rent', 'On its way'],
      ['rest', 'October rent', 'Paid'],
      ['first', 'October rent', 'Paid'],
    ]);
  });

  it('name everything a payment covered, and what was sent ahead or came back', () => {
    const deposit = charge({
      id: 'deposit',
      kind: 'DEPOSIT',
      dueDate: d('2026-10-01'),
      description: 'setup:deposit:lease-1',
    });
    const receipts = buildReceipts([
      {
        charges: [october, deposit],
        payments: [
          payment({ id: 'both', amountCents: 370_000, paidAt: d('2026-10-01') }),
          payment({ id: 'ahead', amountCents: 5_000, paidAt: d('2026-10-05') }),
          payment({ id: 'back', status: 'REFUNDED', paidAt: d('2026-10-06') }),
          payment({ id: 'declined', status: 'FAILED', paidAt: null, createdAt: d('2026-10-07') }),
        ],
      },
    ]);
    expect(receipts.map((r) => [r.paymentId, r.label, r.statusLabel])).toEqual([
      ['declined', 'Payment', 'Failed'],
      ['back', 'Payment', 'Refunded'],
      ['ahead', 'Paid ahead', 'Paid'],
      ['both', 'October rent and security deposit', 'Paid'],
    ]);
  });

  it('say what came in, and what went back of it', () => {
    const part = (id: string, amountCents: number, change: Partial<LedgerPayment>) =>
      payment({
        ...{ id, amountCents, status: 'REFUNDED', providerReference: `refund:rent:${id}` },
        ...change,
      });
    const [receipt, ...others] = buildReceipts([
      {
        charges: [october],
        payments: [
          payment({ id: 'rent', amountCents: 169_000, cardFeeCents: 4_930 }),
          part('cash', 10_000, {
            ...{ refundedAt: d('2026-10-20'), refundedWith: 'CASH' },
            refundNote: 'Sorry about the heat',
          }),
          part('card', 5_000, { refundedAt: d('2026-10-25'), cardFeeCents: 145 }),
          part('other', 1_000, { refundedAt: d('2026-10-15'), refundedWith: 'OTHER' }),
        ],
      },
    ]);
    expect(others).toEqual([]);
    expect(receipt).toMatchObject({
      ...{ label: 'October rent', statusLabel: 'Paid' },
      ...{ amountCents: 185_000, cardFeeCents: 5_075 },
    });
    expect(receipt.refunds).toEqual([
      { amountCents: 5_000, cardFeeCents: 145, date: d('2026-10-25') },
      { amountCents: 10_000, cardFeeCents: 0, date: d('2026-10-20'), method: 'Cash' },
      { amountCents: 1_000, cardFeeCents: 0, date: d('2026-10-15') },
    ]);
  });

  it('say so when the bank took it back', () => {
    const [receipt] = buildReceipts([
      {
        charges: [october],
        payments: [
          payment({
            ...{ id: 'check', status: 'FAILED', failure: 'returned' },
            ...{ paidWith: 'CHECK', checkNumber: '1042', returnedOn: d('2026-10-09') },
          }),
        ],
      },
    ]);
    expect(receipt).toMatchObject({
      ...{ label: 'Payment', statusLabel: 'Returned', method: 'Check 1042' },
      reason: 'Taken back by the bank',
    });
  });

  it('say what became of a deposit', () => {
    const by = { depositReturnId: 'return' };
    const cleaning = charge({
      ...{ id: 'cleaning', kind: 'OTHER', amountCents: 20_000, ...by },
      ...{ dueDate: d('2026-11-20'), description: 'Cleaning' },
    });
    const receipts = buildReceipts([
      {
        charges: [october, cleaning],
        payments: [
          payment({ id: 'rent', amountCents: 185_000, paidAt: d('2026-10-01') }),
          payment({
            ...{ id: 'held', status: 'REFUNDED', amountCents: 150_000, ...by },
            ...{ paidAt: d('2026-10-01'), providerReference: 'deposit:rent:return' },
          }),
          payment({
            ...{ id: 'kept', amountCents: 20_000, ...by },
            ...{ paidAt: d('2026-11-20'), providerReference: 'kept:return:lease-1' },
          }),
        ],
      },
    ]);
    expect(
      receipts.map(({ paymentId, label, statusLabel, method }) => [
        paymentId,
        label,
        statusLabel,
        method,
      ]),
    ).toEqual([
      ['kept', 'Cleaning', 'Paid', 'Deposit'],
      ['rent', 'October rent', 'Paid', undefined],
      ['held', 'Security deposit', 'Settled', 'Deposit'],
    ]);
  });

  it('say how the money was handed over, where that is known, and never what was noted', () => {
    const receipts = buildReceipts([
      {
        charges: [],
        payments: [
          payment({
            id: 'check',
            paidAt: d('2026-10-05'),
            paidWith: 'CHECK',
            checkNumber: '1042',
            note: 'Bounced once before',
          }),
          payment({ id: 'cash', paidAt: d('2026-10-04'), paidWith: 'CASH' }),
          payment({
            id: 'other',
            paidAt: d('2026-10-03'),
            paidWith: 'OTHER',
            note: 'Traded for work',
          }),
          payment({ id: 'before', paidAt: d('2026-10-02') }),
          payment({ id: 'by itself', paidAt: d('2026-10-01'), autopayRunId: 'run' }),
        ],
      },
    ]);
    expect(receipts.map(({ method }) => method)).toEqual([
      'Check 1042',
      'Cash',
      undefined,
      undefined,
      'Autopay',
    ]);
    expect(JSON.stringify(receipts)).not.toMatch(/Bounced|Traded/);
  });

  it('come from all leases, the newest first, and are never too many', () => {
    const lease = (id: string, day: string) => ({
      charges: [charge({ id, leaseId: id, dueDate: d(day) })],
      payments: [payment({ id: `paid-${id}`, leaseId: id, paidAt: d(day) })],
    });
    const all = [
      lease('old', '2026-09-01'),
      lease('new', '2026-11-01'),
      lease('mid', '2026-10-01'),
    ];
    expect(buildReceipts(all).map((r) => r.label)).toEqual([
      'November rent',
      'October rent',
      'September rent',
    ]);
    expect(buildReceipts(all, 2)).toHaveLength(2);
  });
});

describe('the last rent that is paid', () => {
  const october = charge({
    id: 'oct',
    dueDate: d('2026-10-01'),
    description: 'rent:lease-1:2026-10',
  });
  const november = charge({ id: 'nov' });

  it('is the latest one that nothing is left of', () => {
    const paid = (payments: LedgerPayment[]) =>
      lastRentPaid([{ charges: [november, october], payments }]);
    expect(paid([])).toBeNull();
    expect(paid([payment({ amountCents: 184_999 })])).toBeNull();
    expect(paid([payment({ amountCents: 200_000 })])).toEqual({
      dueDate: october.dueDate,
      way: false,
    });
    expect(paid([payment({}), payment({ status: 'PENDING', paidAt: null })])).toEqual({
      dueDate: november.dueDate,
      way: true,
    });
    expect(paid([payment({}), payment({ status: 'FAILED' })])).toEqual({
      dueDate: october.dueDate,
      way: false,
    });
  });

  it('is looked for on all leases, and nothing but rent counts', () => {
    const fee = charge({
      id: 'fee',
      kind: 'LATE_FEE',
      amountCents: 5_000,
      dueDate: d('2026-12-06'),
      description: 'late-fee:lease-1:2026-12',
    });
    const free = charge({ id: 'free', amountCents: 0, dueDate: d('2026-12-01') });
    expect(
      lastRentPaid([
        { charges: [october], payments: [payment({})] },
        { charges: [november, free, fee], payments: [payment({ amountCents: 190_000 })] },
      ]),
    ).toEqual({ dueDate: november.dueDate, way: false });
  });
});
