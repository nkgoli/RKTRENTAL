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

/** "$1,850.50" in cents, or null when it is no amount. */
export function parseAmount(value: string): Cents | null {
  const cleaned = value.replace(/[$,\s]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const cents = toCents(cleaned);
  return cents <= MAX_CENTS ? cents : null;
}

/** The same for one that has to be more than nothing. */
export const parseDollars = (value: string): Cents | null => parseAmount(value) || null;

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

/** What a manager makes of a charge. Nothing at all waives it. */
export type ChargeInput = { amountCents: Cents; reason: string | null };
export type ChargeProblems = Partial<Record<'amount' | 'reason', string>>;

export function parseChargeInput(
  form: FormLike,
): { ok: true; data: ChargeInput } | { ok: false; problems: ChargeProblems } {
  const problems: ChargeProblems = {};
  const amountCents = parseAmount(String(form.get('amount') ?? ''));
  if (amountCents === null) problems.amount = 'Enter an amount, like 1,850.00.';
  const reason = String(form.get('reason') ?? '').trim();
  if (reason.length > 500) problems.reason = 'Use up to 500 characters.';
  if (amountCents === null || problems.reason) return { ok: false, problems };
  return { ok: true, data: { amountCents, reason: reason || null } };
}
