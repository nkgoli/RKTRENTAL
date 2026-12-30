import { describe, expect, it } from 'vitest';
import { PaidWith } from '@prisma/client';
import {
  describePayment,
  ledgerReach,
  paymentHistory,
  paymentMethod,
  planRentCharges,
  type RentSchedule,
  type LedgerCharge,
  type LedgerPayment,
} from '@/lib/ledger';
import { actsOf, type PaymentActs } from '@/lib/ledger/acts';
import {
  heldPaymentRef,
  isManual,
  isOnline,
  keptRef,
  refundedFrom,
  refundRef,
  type PaymentStatusName,
} from '@/lib/ledger/core';
import {
  parseChargeInput,
  parseExtraInput,
  parseDollars,
  parseNewCharge,
  parseNote,
  parsePaymentInput,
  parsePayoutInput,
  parseReason,
  parseRefundAmount,
  parseRefundInput,
  parseReturnInput,
  parseSince,
} from '@/lib/ledger/payment-input';
import { PAID_WITH } from '@/lib/ledger/statement';
import { withRefunds } from '@/lib/ledger/with-refunds';

const d = (day: string) => new Date(`${day}T00:00:00.000Z`);
const now = new Date('2026-12-22T15:00:00.000Z');
const lease: RentSchedule = {
  id: 'L1',
  startDate: d('2024-03-01'),
  endDate: d('2027-02-28'),
  monthlyRentCents: 185_000,
  lateFeeCents: 0,
  graceDays: 5,
  steps: null,
  extras: [],
  status: 'ACTIVE',
  term: 'FIXED',
  nextStart: null,
};
const rent = (month: string): LedgerCharge => ({
  leaseId: 'L1',
  kind: 'RENT',
  amountCents: 185_000,
  dueDate: d(`${month}-01`),
  description: `rent:L1:${month}`,
});
const paid = (day: string): LedgerPayment => ({
  leaseId: 'L1',
  amountCents: 185_000,
  status: 'SUCCEEDED',
  paidAt: d(day),
});
const months = (charges: { description?: string | null }[]) =>
  charges.map(({ description }) => description!.slice(-7));

describe('what the day of a payment does to the ledger', () => {
  const ledger = [rent('2026-11'), rent('2026-12')];

  it('adds nothing on a day whose rent is there', () => {
    for (const day of ['2026-12-22', '2026-12-01', '2026-11-03'])
      expect(ledgerReach(lease, ledger, [], d(day), now)).toEqual({
        added: [],
        tooEarly: false,
        from: '2026-11',
      });
  });

  it('adds the rent since the month it came in, as the next page would', () => {
    const { added, tooEarly, from } = ledgerReach(lease, ledger, [], d('2026-09-04'), now);
    expect([months(added), tooEarly, from]).toEqual([['2026-09', '2026-10'], false, '2026-09']);
    expect(planRentCharges(lease, ledger, [paid('2026-09-04')], now)).toEqual(added);
    // Another payment brings the same months already.
    expect(ledgerReach(lease, ledger, [paid('2026-09-02')], d('2026-09-04'), now).added).toEqual(
      [],
    );
  });

  it('goes by the lease’s own rent, whatever somebody added by hand', () => {
    const byHand = { ...rent('2026-08'), description: 'Stayed longer' };
    expect(ledgerReach(lease, [byHand, ...ledger], [], d('2026-11-03'), now)).toEqual({
      added: [],
      tooEarly: false,
      from: '2026-11',
    });
  });

  it('is too early before the months that can still be added', () => {
    expect(ledgerReach(lease, ledger, [], d('2025-12-03'), now)).toMatchObject({
      tooEarly: false,
      from: '2025-12',
    });
    expect(ledgerReach(lease, ledger, [], d('2025-11-30'), now)).toMatchObject({
      tooEarly: true,
      from: '2025-12',
    });
    // Rent that has been charged for longer can be paid for longer.
    const older = Array.from({ length: 24 }, (_, i) =>
      rent(`${2025 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`),
    );
    expect(ledgerReach(lease, older, [], d('2025-01-03'), now)).toEqual({
      added: [],
      tooEarly: false,
      from: '2025-01',
    });
    expect(ledgerReach(lease, older, [], d('2024-12-31'), now)).toMatchObject({
      tooEarly: true,
      from: '2025-01',
    });
    // What was entered long ago is no reason to refuse the money of today.
    expect(ledgerReach(lease, ledger, [paid('2025-06-01')], d('2026-12-22'), now).tooEarly).toBe(
      false,
    );
  });

  it('adds nothing to a lease that was entered with the rent to begin with', () => {
    const since = (day: string) => ({ ...lease, chargedFrom: d(day) });
    for (const day of ['2026-11-28', '2026-09-04', '2024-03-01'])
      expect(ledgerReach(since('2026-12-01'), [rent('2026-12')], [], d(day), now)).toEqual({
        added: [],
        tooEarly: false,
        from: '2026-12',
      });
    // It begins there without any payment, and the deposit somebody holds since then changes nothing.
    const held = { ...paid('2024-02-29'), providerReference: heldPaymentRef('L1') };
    for (const payments of [[], [held], [held, paid('2026-10-02')]]) {
      const charged = (day: string) => months(planRentCharges(since(day), [], payments, now));
      expect(charged('2026-10-01')).toEqual(['2026-10', '2026-11', '2026-12']);
      expect(charged('2026-12-01')).toEqual(['2026-12']);
      expect(charged('2027-01-01')).toEqual([]);
    }
  });

  it('takes money from before the first day, and for a lease that is over', () => {
    const young = { ...lease, startDate: d('2026-12-10'), endDate: d('2027-12-09') };
    expect(ledgerReach(young, [], [], d('2026-11-20'), now)).toEqual({
      added: [],
      tooEarly: false,
      from: null,
    });
    const over = { ...lease, status: 'ENDED' as const };
    expect(ledgerReach(over, ledger, [], d('2025-01-05'), now)).toEqual({
      added: [],
      tooEarly: false,
      from: '2026-11',
    });
  });
});

describe('what is entered about a payment', () => {
  const form = (change: Record<string, string> = {}) => {
    const data = new FormData();
    for (const [name, value] of Object.entries({
      amount: '1,850.00',
      date: '2026-12-03',
      paidWith: 'CHECK',
      checkNumber: ' 1042 ',
      note: ' Dropped off at the office ',
      ...change,
    }))
      data.set(name, value);
    return data;
  };
  const problems = (change: Record<string, string>) => {
    const parsed = parsePaymentInput(form(change), now);
    return parsed.ok ? null : parsed.problems;
  };

  it('is read as it was typed', () => {
    expect(parsePaymentInput(form(), now)).toEqual({
      ok: true,
      data: {
        amountCents: 185_000,
        paidAt: d('2026-12-03'),
        paidWith: 'CHECK',
        checkNumber: '1042',
        note: 'Dropped off at the office',
      },
    });
    // Only a check or a money order has a number, whatever was typed before.
    expect(parsePaymentInput(form({ paidWith: 'CASH', note: '' }), now)).toMatchObject({
      data: { paidWith: 'CASH', checkNumber: null, note: null },
    });
    expect(parsePaymentInput(form({ paidWith: 'MONEY_ORDER' }), now)).toMatchObject({
      data: { checkNumber: '1042' },
    });
  });

  it('says which field is wrong', () => {
    expect(problems({ amount: '', date: '', paidWith: '' })).toEqual({
      amount: 'Enter an amount, like 1,850.00.',
      date: 'Enter the date you received it.',
      paidWith: 'Choose how it was paid.',
    });
    for (const amount of ['0', '-5', '1.234', 'abc', '100000000'])
      expect(problems({ amount })).toHaveProperty('amount');
    for (const date of ['2026-02-30', '12/03/2026', 'soon'])
      expect(problems({ date })).toHaveProperty('date');
    for (const paidWith of ['BARTER', 'toString'])
      expect(problems({ paidWith })).toHaveProperty('paidWith');
    expect(problems({ checkNumber: '1'.repeat(41), note: 'n'.repeat(501) })).toEqual({
      checkNumber: 'Use up to 40 characters.',
      note: 'Use up to 500 characters.',
    });
  });

  it('is not from the future, wherever the manager is', () => {
    expect(problems({ date: '2026-12-22' })).toBeNull();
    // Further east it is tomorrow already.
    expect(problems({ date: '2026-12-23' })).toBeNull();
    expect(problems({ date: '2026-12-24' })).toEqual({ date: 'This date is in the future.' });
  });

  it('reads dollars in cents', () => {
    expect(['1850', '$1,850.50', ' 0.5 ', '99,999,999.99'].map(parseDollars)).toEqual([
      185_000, 185_050, 50, 9_999_999_999,
    ]);
    expect(['', '0', '0.00', '1.850,00', '1e3'].map(parseDollars)).toEqual(Array(5).fill(null));
  });
});

describe('what is entered about money that went back', () => {
  const form = (fields: Record<string, string>) => {
    const data = new FormData();
    for (const [name, value] of Object.entries(fields)) data.set(name, value);
    return data;
  };
  const problemsOf = <P>(parsed: { ok: true } | { ok: false; problems: P }) =>
    parsed.ok ? null : parsed.problems;

  it('is read as it was typed', () => {
    const typed = {
      ...{ amount: '$50', date: '2026-12-10', paidWith: 'CHECK' },
      ...{ checkNumber: ' 2051 ', note: ' Paid twice ' },
    };
    expect(parseRefundInput(form(typed), now)).toEqual({
      ok: true,
      data: {
        ...{ amountCents: 5_000, refundedOn: d('2026-12-10'), paidWith: 'CHECK' },
        ...{ checkNumber: '2051', note: 'Paid twice' },
      },
    });
    expect(parseRefundInput(form({ ...typed, paidWith: 'CASH', note: '' }), now)).toMatchObject({
      data: { checkNumber: null, note: null },
    });
    expect(problemsOf(parseRefundInput(form({}), now))).toEqual({
      amount: 'Enter an amount, like 50.00.',
      date: 'Enter the date it went back.',
      paidWith: 'Choose how it was paid.',
    });
    expect(problemsOf(parseRefundInput(form({ ...typed, date: '2026-12-24' }), now))).toEqual({
      date: 'This date is in the future.',
    });
    // The provider needs to know no more than how much.
    expect(parseRefundAmount(form({ amount: '50.00' }))).toEqual({ ok: true, data: 5_000 });
    for (const amount of ['', '0', '-5', 'all'])
      expect(problemsOf(parseRefundAmount(form({ amount })))).toHaveProperty('amount');
  });

  it('says when the bank took it back, with or without a fee', () => {
    const read = (fields: Record<string, string>) =>
      parseReturnInput(form({ date: '2026-12-09', ...fields }), now);
    const data = { returnedOn: d('2026-12-09'), feeCents: 3_500 };
    expect(read({ fee: '$35.00' })).toEqual({ ok: true, data });
    for (const fee of ['', '0'])
      expect(read({ fee })).toEqual({ ok: true, data: { ...data, feeCents: 0 } });
    expect(problemsOf(read({ fee: 'some', date: '' }))).toEqual({
      date: 'Enter the date it came back.',
      fee: 'Enter an amount, like 35.00.',
    });
    expect(problemsOf(read({ date: '2026-12-24' }))).toEqual({
      date: 'This date is in the future.',
    });
  });

  it('can be a note alone', () => {
    expect(parseNote(form({ note: ' Paid by a friend ' }))).toEqual({
      ok: true,
      data: 'Paid by a friend',
    });
    expect(parseNote(form({ note: ' ' }))).toEqual({ ok: true, data: null });
    expect(problemsOf(parseNote(form({ note: 'n'.repeat(501) })))).toEqual({
      note: 'Use up to 500 characters.',
    });
  });
});

describe('what is entered about a payout', () => {
  const read = (change: Record<string, string> = {}) => {
    const data = new FormData();
    const typed = {
      ...{ propertyId: 'PR1', month: '2026-12', date: '2026-12-10' },
      ...{ amount: '$1,700.00', kept: '150', paidWith: 'CHECK', checkNumber: '1042', note: ' ' },
    };
    for (const [name, value] of Object.entries({ ...typed, ...change })) data.set(name, value);
    return parsePayoutInput(data, now);
  };
  const problems = (change: Record<string, string>) => {
    const parsed = read(change);
    return parsed.ok ? null : parsed.problems;
  };

  it('is read as it was typed', () => {
    const sent = {
      ...{ propertyId: 'PR1', month: '2026-12', sentOn: d('2026-12-10') },
      ...{ amountCents: 170_000, keptCents: 15_000 },
      ...{ paidWith: 'CHECK', checkNumber: '1042', note: null },
    };
    expect(read()).toEqual({ ok: true, data: sent });
    expect(read({ kept: '', paidWith: 'ZELLE', note: 'Nov and Dec' })).toEqual({
      ok: true,
      data: { ...sent, keptCents: 0, paidWith: 'ZELLE', checkNumber: null, note: 'Nov and Dec' },
    });
  });

  it('needs no way when all of it was kept', () => {
    for (const paidWith of ['', 'CHECK'])
      expect(read({ amount: '0', kept: '1,850', paidWith })).toMatchObject({
        ok: true,
        data: { amountCents: 0, keptCents: 185_000, paidWith: null, checkNumber: null },
      });
    // With nothing kept either, there is nothing to write down.
    for (const kept of ['', '0'])
      expect(problems({ amount: '0', kept, paidWith: '' })).toEqual({
        amount: 'Enter an amount, like 1,850.00.',
      });
  });

  it('says every field that is wrong at once', () => {
    expect(
      problems({
        ...{ propertyId: '', month: '', date: '', amount: '', kept: 'some', paidWith: '' },
        note: 'n'.repeat(501),
      }),
    ).toEqual({
      propertyId: 'Choose a property.',
      month: 'Choose a month.',
      date: 'Enter the date you sent it.',
      amount: 'Enter an amount, like 1,850.00.',
      kept: 'Enter an amount, like 150.00.',
      paidWith: 'Choose how it was paid.',
      note: 'Use up to 500 characters.',
    });
    expect(problems({ checkNumber: '1'.repeat(41) })).toEqual({
      checkNumber: 'Use up to 40 characters.',
    });
    for (const month of ['2026-13', '2026-1', '2026-12-01', 'December'])
      expect(problems({ month })).toEqual({ month: 'Choose a month.' });
    for (const amount of ['-5', '1.234', 'abc']) {
      expect(problems({ amount })).toHaveProperty('amount');
      expect(problems({ kept: amount })).toHaveProperty('kept');
    }
  });

  it('is for a month that has begun, and sent near it', () => {
    expect(problems({ month: '2027-01' })).toEqual({ month: 'This month is still to come.' });
    expect(problems({ date: '2026-12-24' })).toEqual({ date: 'This date is in the future.' });
    // An owner may get it ahead of the month, and a payout of long ago can be added later.
    expect(problems({ date: '2025-12-02' })).toBeNull();
    expect(problems({ month: '2024-02', date: '2026-12-01' })).toBeNull();
    // One digit off, like 2016 for 2026. The year 26 isn't one at all.
    expect(problems({ date: '0026-12-10' })).toEqual({ date: 'Enter the date you sent it.' });
    expect(problems({ date: '2016-12-10' })).toEqual({
      date: 'This is more than a year before that month.',
    });
  });
});

describe('a payment in a list', () => {
  const manual: LedgerPayment = {
    ...paid('2026-12-03'),
    id: 'p1',
    providerReference: 'manual:L1:abc',
    paidWith: 'CHECK',
    checkNumber: '1042',
    note: 'Half now',
  };

  it('is called what it was paid with', () => {
    expect(describePayment(manual)).toBe('Check 1042');
    expect(describePayment({ ...manual, checkNumber: null })).toBe('Check');
    expect(describePayment({ paidWith: 'BANK_TRANSFER' })).toBe('Bank transfer');
    expect(describePayment({ paidWith: 'CASH_APP' })).toBe('Cash App');
    // Whatever the database keeps can be chosen, and the other way round.
    expect(new Set(Object.keys(PAID_WITH))).toEqual(new Set(Object.keys(PaidWith)));
    // Recorded before the app asked, or paid in the app.
    expect(describePayment({ providerReference: 'manual:L1:abc' })).toBe('Recorded manually');
    expect(paymentMethod({ providerReference: 'manual:L1:abc' })).toBe('Cash or check');
    expect(paymentMethod({ providerReference: 'pi_1' })).toBe('Online payment');
    // By itself, whether the provider has an answer yet or not.
    for (const providerReference of ['pi_1', null]) {
      const autopay = { providerReference, autopayRunId: 'run' };
      expect([describePayment(autopay), paymentMethod(autopay)]).toEqual(['Autopay', 'Autopay']);
    }
  });

  const history = (payments: LedgerPayment[], charges?: Parameters<typeof paymentHistory>[3]) =>
    paymentHistory(payments, [], now, charges);

  it('opens as it was entered', () => {
    expect(history([manual])[0].entry).toEqual({
      id: 'p1',
      amountCents: 185_000,
      date: '2026-12-03',
      paidWith: 'CHECK',
      checkNumber: '1042',
      note: 'Half now',
    });
    for (const providerReference of ['pi_1', 'seed:L1:2026-12', null])
      expect(history([{ ...manual, providerReference }])[0].entry).toBeNull();
  });

  it('keeps the note beside it', () => {
    expect(history([manual, { ...paid('2026-11-02'), id: 'p0' }])).toMatchObject([
      { reference: 'Check 1042', method: 'Check 1042', note: 'Half now', entry: { id: 'p1' } },
      { reference: 'Recorded manually', method: 'Cash or check', note: null, entry: null },
    ]);
  });

  /** A part of a payment that went back. */
  const back = (
    amountCents: number,
    day: string | null,
    change: Partial<LedgerPayment> = {},
  ): LedgerPayment => ({
    ...{ leaseId: 'L1', id: `r-${day}`, status: 'REFUNDED', amountCents },
    providerReference: refundRef('p1', `${day}`),
    refundedAt: day ? new Date(`${day}T18:00:00Z`) : null,
    ...change,
  });
  const cash = { refundedWith: 'CASH' as const, refundNote: 'Paid twice' };

  it('says what came in, and beneath it what went back', () => {
    const left = { ...manual, amountCents: 170_000 };
    const [first, second] = [back(5_000, '2026-12-10', cash), back(10_000, '2026-12-15')];
    const [line, ...others] = history([left, first, second]);
    expect(others).toEqual([]);
    expect(line).toMatchObject({ amountCents: 185_000, leftCents: 170_000, status: 'SUCCEEDED' });
    expect(line.entry?.amountCents).toBe(185_000);
    expect(line.refunds).toEqual([
      {
        ...{ id: 'r-2026-12-15', date: second.refundedAt, amountCents: 10_000 },
        // Before the app asked, nobody said how. It was a manager all the same.
        ...{ method: null, note: null },
        entry: {
          ...{ id: 'r-2026-12-15', amountCents: 10_000, date: '2026-12-15' },
          ...{ paidWith: null, checkNumber: '', note: '' },
        },
      },
      {
        ...{ id: 'r-2026-12-10', date: first.refundedAt, amountCents: 5_000 },
        ...{ method: 'Cash', note: 'Paid twice' },
        entry: {
          ...{ id: 'r-2026-12-10', amountCents: 5_000, date: '2026-12-10' },
          ...{ paidWith: 'CASH', checkNumber: '', note: 'Paid twice' },
        },
      },
    ]);
    // What the last payment was is what came in that day.
    expect(withRefunds([left, first, second])[0]).toMatchObject({ amountCents: 185_000 });
  });

  it('says so too when nothing is left of it', () => {
    const gone: LedgerPayment = {
      ...{ ...manual, status: 'REFUNDED', amountCents: 180_000 },
      ...{ refundedAt: null, refundedWith: 'CHECK', refundNumber: '2051' },
    };
    const [line] = history([gone, back(5_000, '2026-12-10', cash)]);
    expect(line).toMatchObject({ amountCents: 185_000, leftCents: 0, status: 'REFUNDED' });
    expect(line.refunds).toMatchObject([
      { id: 'r-2026-12-10', amountCents: 5_000 },
      // The payment's own row says what went back last. An older one doesn't know the day.
      { id: 'p1', amountCents: 180_000, date: null, method: 'Check 2051', entry: { date: '' } },
    ]);
  });

  it('leaves what the provider gave back to the provider', () => {
    const online: LedgerPayment = {
      ...{ ...paid('2026-12-03'), id: 'p1', providerReference: 'pi_1' },
      ...{ amountCents: 100_000, cardFeeCents: 2_900 },
    };
    const parts = [
      back(85_000, '2026-12-10', { cardFeeCents: 2_465 }),
      back(500, '2026-12-12', cash),
    ];
    const [line] = history([online, ...parts]);
    expect(line).toMatchObject({ leftCents: 100_000, leftFeeCents: 2_900 });
    expect(line.refunds).toMatchObject([
      { method: 'Cash', entry: { amountCents: 500 } },
      { method: 'Online', entry: null },
    ]);
    expect(withRefunds([online, ...parts])[0]).toMatchObject({
      ...{ amountCents: 185_500, cardFeeCents: 5_365 },
    });
  });

  it('that a deposit statement settled was not given back by itself', () => {
    const settled: LedgerPayment = { ...manual, status: 'REFUNDED', depositReturnId: 'R1' };
    expect(history([settled])[0]).toMatchObject({
      ...{ amountCents: 185_000, ofDeposit: true, refunds: [], entry: null },
    });
  });

  it('says when the bank took it back, and what that cost', () => {
    const returned: LedgerPayment = {
      ...{ ...manual, amountCents: 180_000, status: 'FAILED', failure: 'returned' },
      returnedOn: d('2026-12-09'),
    };
    const fee = { returnedPaymentId: 'p1', amountCents: 3_500 };
    const others = [{ returnedPaymentId: null, amountCents: 1 }, fee];
    const [line] = history([returned, back(5_000, '2026-12-05', cash)], others);
    expect(line).toMatchObject({
      ...{ amountCents: 185_000, status: 'FAILED', reason: 'Taken back by the bank' },
      returned: { on: '2026-12-09', feeCents: 3_500 },
    });
    // First it has to be there again.
    expect(line.refunds).toMatchObject([{ amountCents: 5_000, entry: null }]);
    expect(history([returned])[0].returned).toEqual({ on: '2026-12-09', feeCents: 0 });
    expect(history([manual], others)[0].returned).toBeNull();
    // The provider doesn't say when its bank did.
    const online = { ...returned, providerReference: 'pi_1', returnedOn: null };
    expect(history([online])[0].returned).toEqual({ on: null, feeCents: 0 });
    expect(history([{ ...online, failure: 'money' }])[0].returned).toBeNull();
  });
});

describe('what a manager can do about a payment', () => {
  const does = (change: Partial<LedgerPayment>) =>
    (Object.entries(actsOf({ ...paid('2026-12-03'), ...change })) as [keyof PaymentActs, boolean][])
      .filter(([, can]) => can)
      .map(([act]) => act);
  const [byHand, held] = [{ providerReference: 'manual:L1:a' }, heldPaymentRef('L1')];
  const as = (status: PaymentStatusName) => ({ status });

  it('depends on who wrote it down, and where the money is', () => {
    expect(does({ ...byHand, paidWith: 'CHECK' })).toEqual(['edit', 'refund', 'returned', 'move']);
    expect(does(byHand)).toContain('returned');
    // No bank takes cash back.
    expect(does({ ...byHand, paidWith: 'CASH' })).toEqual(['edit', 'refund', 'move']);
    expect(does({ ...byHand, ...as('REFUNDED') })).toEqual(['edit', 'move']);
    const returned = { ...as('FAILED'), returnedOn: d('2026-12-09') };
    expect(does({ ...byHand, ...returned })).toEqual(['edit', 'returned', 'move']);
    expect(does({ providerReference: held })).toEqual(['edit', 'refund']);
  });

  it('is little about what the provider keeps', () => {
    const online = { providerReference: 'pi_1' };
    expect(does(online)).toEqual(['refund', 'refundOnline', 'note']);
    // Without a reference nobody can be asked to give it back.
    expect(does({ providerReference: null })).toEqual(['refund', 'note']);
    for (const status of ['PENDING', 'FAILED', 'REFUNDED'] as const)
      expect(does({ ...online, status })).toEqual(['note']);
    const answered = { ...online, answeredByHand: true };
    expect(does(answered)).toEqual(['refund', 'refundOnline', 'note', 'answer']);
    expect(does({ ...answered, ...as('FAILED') })).toEqual(['note', 'answer']);
    expect(does({ ...answered, ...as('REFUNDED') })).toEqual(['note']);
  });

  it('is nothing about what went back, and what a deposit statement settled', () => {
    expect(does({ providerReference: refundRef('p1', 'a'), ...as('REFUNDED') })).toEqual([]);
    expect(does({ providerReference: refundRef('p1', 'a:held'), ...as('REFUNDED') })).toEqual([]);
    const settled = { depositReturnId: 'R1' };
    expect(does({ ...byHand, ...settled, ...as('REFUNDED') })).toEqual([]);
    expect(does({ providerReference: keptRef('R1', 'L1'), ...settled })).toEqual([]);
  });

  it('follows from the reference it has', () => {
    const kind = (providerReference: string | null) => {
      const payment = { providerReference };
      return [isManual(payment), isOnline(payment), refundedFrom(payment)];
    };
    expect(kind('manual:L1:a')).toEqual([true, false, null]);
    expect(kind(held)).toEqual([true, false, null]);
    expect(kind('pi_1')).toEqual([false, true, null]);
    expect(kind('seed:L1:2026-12')).toEqual([false, true, null]);
    expect(kind(refundRef('p1', 'a'))).toEqual([false, false, 'p1']);
    expect(kind(refundRef('p1', 'a:held'))).toEqual([false, false, 'p1']);
    expect(kind(keptRef('R1', 'L1'))).toEqual([false, false, null]);
    expect(kind(null)).toEqual([false, false, null]);
  });
});

const formOf = (entries: Record<string, string>) => {
  const form = new FormData();
  for (const [name, value] of Object.entries(entries)) form.set(name, value);
  return form;
};

describe('what is charged each month, or taken off', () => {
  const typed = { name: 'Parking', amount: '50', from: 'start', until: '' };
  const read = (more: Record<string, string> = {}) =>
    parseExtraInput(formOf({ ...typed, ...more }));
  const since = (value?: string) => parseSince(formOf(value === undefined ? {} : { since: value }));

  it('has a name, an amount and its months', () => {
    const data = { name: 'Parking', cents: 5_000, from: null, until: null };
    expect(read()).toEqual({ ok: true, data });
    expect(read({ name: '  Parking ', amount: ' $1,050.50 ' })).toEqual({
      ok: true,
      data: { ...data, cents: 105_050 },
    });
    expect(read({ from: '2027-02', until: '2027-04' })).toEqual({
      ok: true,
      data: { ...data, from: '2027-02', until: '2027-04' },
    });
    expect(read({ way: 'monthly' })).toEqual({ ok: true, data });
  });

  it('is below zero where it is taken off', () => {
    expect(read({ way: 'discount' })).toMatchObject({ ok: true, data: { cents: -5_000 } });
  });

  it('says what is missing, all of it at once', () => {
    expect(parseExtraInput(new FormData())).toEqual({
      ok: false,
      problems: {
        name: 'Say what it is for.',
        amount: 'Enter an amount, like 50.00.',
        from: 'Choose a month.',
      },
    });
    for (const amount of ['0', '-5', 'some', '1.234'])
      expect(read({ amount })).toEqual({
        ok: false,
        problems: { amount: 'Enter an amount, like 50.00.' },
      });
    expect(read({ name: 'n'.repeat(101) })).toEqual({
      ok: false,
      problems: { name: 'Use up to 100 characters.' },
    });
    expect(read({ name: 'n'.repeat(100) }).ok).toBe(true);
    for (const month of ['2027-13', '2027-1', 'soon', '2027-01-01'])
      expect(read({ from: month, until: month })).toEqual({
        ok: false,
        problems: { from: 'Choose a month.', until: 'Choose a month.' },
      });
  });

  it('is changed all along, or since a month', () => {
    expect(since()).toEqual({ ok: true, data: null });
    expect(since('start')).toEqual({ ok: true, data: null });
    expect(since('2027-02')).toEqual({ ok: true, data: '2027-02' });
    // The months weren't there yet: that isn't all along.
    for (const value of ['', 'soon', '2027-02-01'])
      expect(since(value)).toEqual({ ok: false, problems: { since: 'Choose a month.' } });
  });
});

describe('what a manager makes of a charge', () => {
  const read = (amount: string, reason = '', more: Record<string, string> = {}) =>
    parseChargeInput(formOf({ amount, reason, ...more }));

  it('can be nothing at all', () => {
    const rest = { own: null, payBy: null };
    expect(read('0')).toEqual({ ok: true, data: { amountCents: 0, reason: null, ...rest } });
    expect(read(' $1,700.50 ', ' Heating was out ')).toEqual({
      ok: true,
      data: { amountCents: 170_050, reason: 'Heating was out', ...rest },
    });
  });

  it('can be more time to pay', () => {
    expect(read('5', '', { payBy: ' 2026-12-15 ' })).toMatchObject({
      data: { payBy: d('2026-12-15') },
    });
    for (const payBy of ['2026-02-30', 'soon', '0026-12-15'])
      expect(read('5', '', { payBy })).toEqual({
        ok: false,
        problems: { payBy: 'Enter a valid date.' },
      });
  });

  it('can be everything about one of their own', () => {
    const own = { kind: 'LATE_FEE', description: ' Second notice ', date: '2026-12-10' };
    expect(read('5', '', own)).toMatchObject({
      data: {
        amountCents: 500,
        own: { kind: 'LATE_FEE', description: 'Second notice', dueDate: d('2026-12-10') },
      },
    });
    expect(read('5', '', { ...own, kind: 'constructor', date: '' })).toEqual({
      ok: false,
      problems: { kind: 'Choose a type.', date: 'Enter the day it is due.' },
    });
  });

  it('says what it is for, unless its type does', () => {
    const add = (change: Record<string, string> = {}) =>
      parseNewCharge(
        formOf({ kind: 'OTHER', description: '', date: '2026-12-10', amount: '150', ...change }),
      );
    const isFor = (description: string) => add({ description });
    expect(isFor('Pet fee')).toEqual({
      ok: true,
      data: {
        ...{ kind: 'OTHER', description: 'Pet fee' },
        ...{ dueDate: d('2026-12-10'), amountCents: 15_000 },
      },
    });
    for (const kind of ['RENT', 'DEPOSIT', 'LATE_FEE'])
      expect(add({ kind })).toMatchObject({ ok: true, data: { kind, description: null } });
    const refused = (description: string) => ({ ok: false, problems: { description } });
    expect(add()).toEqual(refused('Say what it is for.'));
    expect(isFor('x'.repeat(200))).toHaveProperty('ok', true);
    expect(isFor('x'.repeat(201))).toEqual(refused('Use up to 200 characters.'));
    // The ledger would take it for one of its own.
    for (const taken of ['rent:L1:2026-12', 'Late-Fee:L1:2026-12', 'prorated:x', 'setup:deposit'])
      expect(isFor(taken)).toEqual(refused('Choose another description.'));
    expect(isFor('Pet rent: extra')).toHaveProperty('ok', true);
    for (const amount of ['0', '', '-5', '1.234'])
      expect(add({ kind: 'RENT', amount })).toEqual({
        ok: false,
        problems: { amount: 'Enter an amount, like 150.00.' },
      });
  });

  it('has a reason or none', () => {
    expect(parseReason(' Agreed ')).toEqual({ ok: true, data: 'Agreed' });
    expect(parseReason(undefined)).toEqual({ ok: true, data: null });
    expect(parseReason('r'.repeat(501))).toHaveProperty('problems.reason');
  });

  it('has to be an amount, with a reason that is not too long', () => {
    for (const amount of ['', '-5', '1.234', 'free', '100000000'])
      expect(read(amount)).toEqual({
        ok: false,
        problems: { amount: 'Enter an amount, like 1,850.00.' },
      });
    expect(read('5', 'r'.repeat(501))).toEqual({
      ok: false,
      problems: { reason: 'Use up to 500 characters.' },
    });
    expect(parseChargeInput(new FormData())).toHaveProperty('problems.amount');
  });
});
