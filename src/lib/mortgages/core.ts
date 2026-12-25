import { addMonths, monthStart, startOfUtcDay, type Cents } from '@/lib/ledger/core';
import { parseDollars } from '@/lib/ledger/payment-input';
import { parseIsoDate, type FormLike } from '@/lib/tenants/validation';

/** A loan that is paid once a month, on the day of its first payment. */
export type LoanTerms = {
  monthlyCents: Cents;
  /** Null: nobody knows when it began, so it counts for every month. */
  firstPaymentOn: Date | null;
  lastPaymentOn: Date | null;
};

export type PaidLoans = {
  /** Every payment that fell due in the range so far. */
  payments: Cents[];
  /** Nothing is counted before this month: no rent is known for then either. */
  since: Date;
};

/** The payment of one month. A 31st is the last day of a shorter month. */
function paymentDay(year: number, month: number, day: number): Date {
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(day, lastDay)));
}

/** Every payment due on these loans from one day until before another. */
export function paymentsDue(loans: readonly LoanTerms[], from: Date, before: Date): Cents[] {
  const due: Cents[] = [];
  const year = from.getUTCFullYear();
  for (let month = from.getUTCMonth(); Date.UTC(year, month) < before.getTime(); month++)
    for (const { monthlyCents, firstPaymentOn: first, lastPaymentOn: last } of loans) {
      const day = paymentDay(year, month, first?.getUTCDate() ?? 1);
      if (day >= from && day < before && !(first && day < first) && !(last && day > last))
        due.push(monthlyCents);
    }
  return due;
}

/** What falls due on these loans in each of some months (YYYY-MM). */
export const dueByMonth = (loans: readonly LoanTerms[], months: readonly string[]) =>
  Object.fromEntries(
    months.map((month): [string, Cents] => {
      const due = paymentsDue(loans, monthStart(month), monthStart(addMonths(month, 1)));
      return [month, due.reduce((sum, cents) => sum + cents, 0)];
    }),
  );

/** Whether there are payments yet to come. */
export const isRunning = ({ lastPaymentOn }: LoanTerms, now: Date): boolean =>
  !lastPaymentOn || lastPaymentOn >= startOfUtcDay(now);

/** What the loans that go on cost a month. */
export const monthlyCost = (loans: readonly LoanTerms[], now: Date): Cents =>
  loans.reduce((sum, loan) => sum + (isRunning(loan, now) ? loan.monthlyCents : 0), 0);

/** Where the mortgages of a property are entered. */
export const mortgagesHref = (propertyId: string, add = false): string =>
  `/returns?${new URLSearchParams({ property: propertyId, ...(add ? { mortgage: 'new' } : {}) })}#mortgages`;

export type MortgageInput = LoanTerms & { firstPaymentOn: Date; lender: string | null };
export type MortgageField =
  'propertyId' | 'monthlyPayment' | 'firstPaymentOn' | 'lastPaymentOn' | 'lender';
export type MortgageProblems = Partial<Record<MortgageField, string>>;

export function parseMortgageInput(
  form: FormLike,
): { ok: true; data: MortgageInput } | { ok: false; problems: MortgageProblems } {
  const text = (name: MortgageField) => String(form.get(name) ?? '').trim();
  const problems: MortgageProblems = {};
  const monthlyCents = parseDollars(text('monthlyPayment'));
  if (!monthlyCents) problems.monthlyPayment = 'Enter an amount, like 1,850.00.';
  const firstPaymentOn = parseIsoDate(text('firstPaymentOn'));
  if (!firstPaymentOn) problems.firstPaymentOn = 'Enter the day of the first payment.';
  const lastPaymentOn = parseIsoDate(text('lastPaymentOn'));
  if (text('lastPaymentOn') && !lastPaymentOn) problems.lastPaymentOn = 'Enter a date.';
  else if (firstPaymentOn && lastPaymentOn && lastPaymentOn < firstPaymentOn)
    problems.lastPaymentOn = 'This is before the first payment.';
  const lender = text('lender');
  if (lender.length > 80) problems.lender = 'Use up to 80 characters.';
  if (!monthlyCents || !firstPaymentOn || Object.keys(problems).length)
    return { ok: false, problems };
  return {
    ok: true,
    data: { monthlyCents, firstPaymentOn, lastPaymentOn, lender: lender || null },
  };
}
