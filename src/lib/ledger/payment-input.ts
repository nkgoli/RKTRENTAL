import { parseIsoDate, type FormLike } from '@/lib/tenants/validation';
import { startOfUtcDay, toCents, type Cents, type PaidWithName } from './core';
import { isNumbered, PAID_WITH } from './statement';

/** What a manager enters about money that came in outside the app. */
export type PaymentInput = {
  amountCents: Cents;
  /** The day it was received. */
  paidAt: Date;
  paidWith: PaidWithName;
  checkNumber: string | null;
  note: string | null;
};
export type PaymentField = 'leaseId' | 'amount' | 'date' | 'paidWith' | 'checkNumber' | 'note';
export type PaymentProblems = Partial<Record<PaymentField, string>>;

const MAX_CENTS = 99_999_999_99;
const DAY_MS = 86_400_000;

/** "$1,850.50" in cents, or null when it is no positive amount. */
export function parseDollars(value: string): Cents | null {
  const cleaned = value.replace(/[$,\s]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const cents = toCents(cleaned);
  return cents > 0 && cents <= MAX_CENTS ? cents : null;
}

export function parsePaymentInput(
  form: FormLike,
  now: Date,
): { ok: true; data: PaymentInput } | { ok: false; problems: PaymentProblems } {
  const text = (name: PaymentField) => String(form.get(name) ?? '').trim();
  const problems: PaymentProblems = {};
  const amountCents = parseDollars(text('amount'));
  if (!amountCents) problems.amount = 'Enter an amount, like 1,850.00.';
  const paidAt = parseIsoDate(text('date'));
  if (!paidAt) problems.date = 'Enter the date you received it.';
  // The next day has already begun further east.
  else if (paidAt.getTime() > startOfUtcDay(now).getTime() + DAY_MS)
    problems.date = 'This date is in the future.';
  const paidWith = text('paidWith') as PaidWithName;
  if (!Object.hasOwn(PAID_WITH, paidWith)) problems.paidWith = 'Choose how it was paid.';
  const checkNumber = isNumbered(paidWith) ? text('checkNumber') : '';
  if (checkNumber.length > 40) problems.checkNumber = 'Use up to 40 characters.';
  const note = text('note');
  if (note.length > 500) problems.note = 'Use up to 500 characters.';
  if (!amountCents || !paidAt || Object.keys(problems).length) return { ok: false, problems };
  return {
    ok: true,
    data: { amountCents, paidAt, paidWith, checkNumber: checkNumber || null, note: note || null },
  };
}
