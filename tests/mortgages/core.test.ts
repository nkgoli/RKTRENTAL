import { describe, expect, it } from 'vitest';
import {
  isRunning,
  monthlyCost,
  parseMortgageInput,
  paymentsDue,
  type LoanTerms,
} from '@/lib/mortgages/core';

const d = (day: string) => new Date(`${day}T00:00:00.000Z`);
const loan = (first: string | null, last: string | null = null, cents = 185_000): LoanTerms => ({
  monthlyCents: cents,
  firstPaymentOn: first ? d(first) : null,
  lastPaymentOn: last ? d(last) : null,
});
const due = (loans: LoanTerms[], from: string, before: string) =>
  paymentsDue(loans, d(from), d(before)).length;

describe('payments due on a loan', () => {
  it('counts one a month, on the day of the first', () => {
    const loans = [loan('2026-03-15')];
    expect(due(loans, '2026-01-01', '2027-01-01')).toBe(10);
    // The day itself counts, the end of the range does not.
    expect(due(loans, '2026-06-15', '2026-06-16')).toBe(1);
    expect(due(loans, '2026-06-01', '2026-06-15')).toBe(0);
    expect(due(loans, '2026-06-16', '2026-07-15')).toBe(0);
  });

  it('pays a 31st on the last day of shorter months', () => {
    const loans = [loan('2025-12-31')];
    expect(due(loans, '2026-02-28', '2026-03-01')).toBe(1);
    expect(due(loans, '2028-02-28', '2028-02-29')).toBe(0);
    expect(due(loans, '2028-02-29', '2028-03-01')).toBe(1);
    expect(due(loans, '2026-01-01', '2027-01-01')).toBe(12);
  });

  it('stops after the last payment', () => {
    expect(due([loan('2024-01-01', '2026-02-01')], '2026-01-01', '2027-01-01')).toBe(2);
    expect(due([loan('2024-01-10', '2026-02-09')], '2026-01-01', '2027-01-01')).toBe(1);
    // A refinanced month is paid to one lender.
    const loans = [loan('2024-01-01', '2026-06-01', 100), loan('2026-07-01', null, 90)];
    expect(paymentsDue(loans, d('2026-05-01'), d('2026-09-01'))).toEqual([100, 100, 90, 90]);
  });

  it('counts every month of a loan nobody knows the start of', () => {
    expect(due([loan(null)], '2020-01-01', '2021-01-01')).toBe(12);
    expect(due([], '2020-01-01', '2021-01-01')).toBe(0);
  });
});

it('adds up the loans that go on', () => {
  const now = new Date('2026-12-23T18:00:00Z');
  expect(isRunning(loan('2026-01-01', '2026-12-23'), now)).toBe(true);
  expect(isRunning(loan('2026-01-01', '2026-12-22'), now)).toBe(false);
  // One that starts next month is a cost as well.
  const loans = [loan('2020-01-01', '2026-11-01'), loan('2027-01-01'), loan(null, null, 5_000)];
  expect(monthlyCost(loans, now)).toBe(190_000);
});

describe('what a manager enters', () => {
  const parse = (fields: Record<string, string>) =>
    parseMortgageInput(new Map(Object.entries({ firstPaymentOn: '2022-03-01', ...fields })));

  it('is kept as entered', () => {
    expect(
      parse({ monthlyPayment: ' $1,850.50 ', lastPaymentOn: '2052-02-01', lender: ' Lone Oak ' }),
    ).toEqual({
      ok: true,
      data: {
        monthlyCents: 185_050,
        firstPaymentOn: d('2022-03-01'),
        lastPaymentOn: d('2052-02-01'),
        lender: 'Lone Oak',
      },
    });
    expect(parse({ monthlyPayment: '1850' })).toMatchObject({
      ok: true,
      data: { lastPaymentOn: null, lender: null },
    });
  });

  it('needs an amount and a first day', () => {
    expect(parse({ firstPaymentOn: '' })).toEqual({
      ok: false,
      problems: {
        monthlyPayment: 'Enter an amount, like 1,850.00.',
        firstPaymentOn: 'Enter the day of the first payment.',
      },
    });
    for (const monthlyPayment of ['0', '-5', 'a lot'])
      expect(parse({ monthlyPayment })).toMatchObject({
        ok: false,
        problems: { monthlyPayment: expect.any(String) },
      });
  });

  it('cannot end before it begins, or on a day that is not there', () => {
    const last = (lastPaymentOn: string) => {
      const result = parse({ monthlyPayment: '1850', lastPaymentOn });
      return result.ok ? null : result.problems.lastPaymentOn;
    };
    expect(last('2022-02-28')).toBe('This is before the first payment.');
    expect(last('2022-02-30')).toBe('Enter a date.');
    expect(last('2022-03-01')).toBeNull();
    expect(parse({ monthlyPayment: '1850', lender: 'x'.repeat(81) })).toMatchObject({
      problems: { lender: 'Use up to 80 characters.' },
    });
  });
});
