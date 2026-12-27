import { describe, expect, it } from 'vitest';
import {
  describePayment,
  ledgerReach,
  paymentEntry,
  paymentHistory,
  paymentMethod,
  planRentCharges,
  type RentSchedule,
  type LedgerCharge,
  type LedgerPayment,
} from '@/lib/ledger';
import { heldPaymentRef } from '@/lib/ledger/core';
import { parseChargeInput, parseDollars, parsePaymentInput } from '@/lib/ledger/payment-input';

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

  it('can be put right only when it was entered by hand and the money is there', () => {
    expect(paymentEntry(manual)).toEqual({
      id: 'p1',
      amountCents: 185_000,
      date: '2026-12-03',
      paidWith: 'CHECK',
      checkNumber: '1042',
      note: 'Half now',
    });
    expect(paymentEntry({ ...manual, status: 'REFUNDED' })).toBeNull();
    for (const providerReference of ['pi_1', 'seed:L1:2026-12', 'refund:p1:abc', null])
      expect(paymentEntry({ ...manual, providerReference })).toBeNull();
  });

  it('keeps the note beside it', () => {
    const now = new Date('2026-12-20');
    expect(paymentHistory([manual, { ...paid('2026-11-02'), id: 'p0' }], [], now)).toMatchObject([
      { reference: 'Check 1042', method: 'Check 1042', note: 'Half now', entry: { id: 'p1' } },
      { reference: 'Recorded manually', method: 'Cash or check', note: null, entry: null },
    ]);
  });
});

describe('what a manager makes of a charge', () => {
  const read = (amount: string, reason = '') => {
    const form = new FormData();
    form.set('amount', amount);
    form.set('reason', reason);
    return parseChargeInput(form);
  };

  it('can be nothing at all', () => {
    expect(read('0')).toEqual({ ok: true, data: { amountCents: 0, reason: null } });
    expect(read(' $1,700.50 ', ' Heating was out ')).toEqual({
      ok: true,
      data: { amountCents: 170_050, reason: 'Heating was out' },
    });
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
