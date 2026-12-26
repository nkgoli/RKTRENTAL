import { describe, expect, it } from 'vitest';
import {
  interestDue,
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

describe('the interest in the payments', () => {
  // $200,000 for thirty years at 6% is $1,199.10 a month.
  const terms = { ...loan('2024-02-01', null, 119_910), amountCents: 20_000_000, rate: 6 };
  const interest = (from: string, before: string, over: Partial<typeof terms> = {}) =>
    interestDue({ ...terms, ...over }, d(from), d(before));

  it('is a month’s on what is still owed', () => {
    expect(interest('2024-02-01', '2024-02-02')).toBe(100_000);
    // $199.10 were paid back.
    expect(interest('2024-03-01', '2024-03-02')).toBe(99_900);
    expect(interest('2024-01-01', '2024-04-01')).toBe(100_000 + 99_900);
  });

  it('gets smaller over the years, as the formula for a loan has it', () => {
    const owedAfter = (payments: number) => {
      const grown = 1.005 ** payments;
      return 20_000_000 * grown - (119_910 * (grown - 1)) / 0.005;
    };
    for (const [year, before] of [
      [2024, 0],
      [2025, 11],
      [2030, 71],
      [2053, 347],
    ]) {
      const payments = year === 2024 ? 11 : 12;
      const paidBack = owedAfter(before) - owedAfter(before + payments);
      const paid = interest(`${year}-01-01`, `${year + 1}-01-01`)!;
      expect(Math.abs(paid - (payments * 119_910 - paidBack))).toBeLessThan(50);
    }
    // The 360th payment is the last.
    expect(interest('2054-01-01', '2054-02-01')).toBeGreaterThan(0);
    expect(interest('2054-03-01', '2060-01-01')).toBe(0);
  });

  it('ends with the last payment, and is all there is when nothing is paid back', () => {
    expect(interest('2024-01-01', '2025-01-01', { lastPaymentOn: d('2024-03-01') })).toBe(199_900);
    expect(interest('2024-01-01', '2025-01-01', { monthlyCents: 100_000 })).toBe(1_100_000);
    expect(interest('2024-01-01', '2025-01-01', { rate: 0 })).toBe(0);
  });

  it('is not known without the amount, the rate or the first day', () => {
    for (const over of [{ amountCents: null }, { rate: null }, { firstPaymentOn: null }])
      expect(interestDue({ ...terms, ...over }, d('2024-01-01'), d('2025-01-01'))).toBeNull();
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
        amountCents: null,
        rate: null,
      },
    });
    expect(parse({ monthlyPayment: '1850' })).toMatchObject({
      ok: true,
      data: { lastPaymentOn: null, lender: null },
    });
  });

  it('may say what was borrowed, and at which rate', () => {
    const borrowed = (loanAmount: string, interestRate: string, monthlyPayment = '1,199.10') => {
      const result = parse({ monthlyPayment, loanAmount, interestRate });
      return result.ok ? [result.data.amountCents, result.data.rate] : result.problems;
    };
    expect(borrowed('$200,000', '6')).toEqual([20_000_000, 6]);
    expect(borrowed('', ' 6.125 %')).toEqual([null, 6.125]);
    expect(borrowed('200000.00', '')).toEqual([20_000_000, null]);
    expect(borrowed('200000', '0')).toEqual([20_000_000, 0]);
    expect(borrowed('much', '6')).toEqual({ loanAmount: 'Enter an amount, like 250,000.00.' });
    for (const rate of ['six', '-6', '6,5', '31', '6.1234'])
      expect(borrowed('200000', rate)).toEqual({ interestRate: 'Enter a rate, like 6.25.' });
    // Interest alone can be paid, but not less than that.
    expect(borrowed('200000', '6', '1000')).toEqual([20_000_000, 6]);
    expect(borrowed('200000', '6', '999.99')).toEqual({
      interestRate: 'The payment doesn’t cover this interest.',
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
