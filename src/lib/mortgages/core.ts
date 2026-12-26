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

/** What it began with, as far as somebody has entered it. */
export type Borrowed = {
  amountCents: Cents | null;
  /** A year, in percent. */
  rate: number | null;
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

/** A month's interest on what is owed. */
const monthsInterest = (owedCents: Cents, rate: number): Cents =>
  Math.round((owedCents * rate) / 1200);

/**
 * The interest in the payments due on a loan from one day until before another: each pays a month's
 * interest on what is still owed, and the rest of it is taken off that. Null when not enough is known.
 */
export function interestDue(
  {
    monthlyCents,
    firstPaymentOn: first,
    lastPaymentOn: last,
    amountCents,
    rate,
  }: LoanTerms & Borrowed,
  from: Date,
  before: Date,
): Cents | null {
  if (!first || amountCents === null || rate === null) return null;
  let owed = amountCents;
  let paid = 0;
  for (let month = first.getUTCMonth(); owed > 0; month++) {
    const day = paymentDay(first.getUTCFullYear(), month, first.getUTCDate());
    if (day >= before || (last && day > last)) break;
    const interest = Math.min(monthlyCents, monthsInterest(owed, rate));
    if (day >= from) paid += interest;
    owed -= monthlyCents - interest;
  }
  return paid;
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

export type MortgageInput = LoanTerms & Borrowed & { firstPaymentOn: Date; lender: string | null };
export type MortgageField =
  | 'propertyId'
  | 'monthlyPayment'
  | 'firstPaymentOn'
  | 'lastPaymentOn'
  | 'lender'
  | 'loanAmount'
  | 'interestRate';
export type MortgageProblems = Partial<Record<MortgageField, string>>;

/** "6.25" or "6.25%", with up to three places. */
function parseRate(value: string): number | null {
  const rate = /^\d{1,2}(\.\d{1,3})?\s*%?$/.test(value) ? parseFloat(value) : NaN;
  return rate <= 30 ? rate : null;
}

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
  const amountCents = parseDollars(text('loanAmount'));
  if (text('loanAmount') && !amountCents) problems.loanAmount = 'Enter an amount, like 250,000.00.';
  const rate = parseRate(text('interestRate'));
  if (text('interestRate') && rate === null) problems.interestRate = 'Enter a rate, like 6.25.';
  // Then nothing would ever be paid back.
  else if (monthlyCents && amountCents && rate && monthsInterest(amountCents, rate) > monthlyCents)
    problems.interestRate = 'The payment doesn’t cover this interest.';
  if (!monthlyCents || !firstPaymentOn || Object.keys(problems).length)
    return { ok: false, problems };
  return {
    ok: true,
    data: {
      monthlyCents,
      firstPaymentOn,
      lastPaymentOn,
      lender: lender || null,
      amountCents,
      rate,
    },
  };
}
