import { parseIsoDate, type FormLike } from '@/lib/tenants/validation';
import {
  monthKey,
  monthStart,
  startOfUtcDay,
  toCents,
  type Cents,
  type PaidWithName,
} from './core';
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
const YEAR_MS = 366 * DAY_MS;

/** "$1,850.50" in cents, or null when it is no amount. */
export function parseAmount(value: string): Cents | null {
  const cleaned = value.replace(/[$,\s]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const cents = toCents(cleaned);
  return cents <= MAX_CENTS ? cents : null;
}

/** The same for one that has to be more than nothing. */
export const parseDollars = (value: string): Cents | null => parseAmount(value) || null;

/** When and how money changed hands outside the app, and what there is to say about it. */
function readHandover(form: FormLike, now: Date, ask: string) {
  const text = (name: string) => String(form.get(name) ?? '').trim();
  const problems: Partial<Record<'date' | 'paidWith' | 'checkNumber' | 'note', string>> = {};
  const day = parseIsoDate(text('date'));
  if (!day) problems.date = ask;
  // The next day has already begun further east.
  else if (day.getTime() > startOfUtcDay(now).getTime() + DAY_MS)
    problems.date = 'This date is in the future.';
  const paidWith = text('paidWith') as PaidWithName;
  if (!Object.hasOwn(PAID_WITH, paidWith)) problems.paidWith = 'Choose how it was paid.';
  const checkNumber = isNumbered(paidWith) ? text('checkNumber') : '';
  if (checkNumber.length > 40) problems.checkNumber = 'Use up to 40 characters.';
  const note = text('note');
  if (note.length > 500) problems.note = 'Use up to 500 characters.';
  return { day, paidWith, checkNumber: checkNumber || null, note: note || null, problems };
}

export function parsePaymentInput(
  form: FormLike,
  now: Date,
): { ok: true; data: PaymentInput } | { ok: false; problems: PaymentProblems } {
  const {
    day: paidAt,
    problems: found,
    ...handover
  } = readHandover(form, now, 'Enter the date you received it.');
  const problems: PaymentProblems = { ...found };
  const amountCents = parseDollars(String(form.get('amount') ?? ''));
  if (!amountCents) problems.amount = 'Enter an amount, like 1,850.00.';
  if (!amountCents || !paidAt || Object.keys(problems).length) return { ok: false, problems };
  return { ok: true, data: { amountCents, paidAt, ...handover } };
}

/** What a manager enters about a payout that they made themselves. */
export type PayoutInput = {
  propertyId: string;
  /** YYYY-MM: the month whose rent it is from. */
  month: string;
  amountCents: Cents;
  /** What they kept of the money, for their fee or for costs. */
  keptCents: Cents;
  sentOn: Date;
  /** Null when all of it was kept. */
  paidWith: PaidWithName | null;
  checkNumber: string | null;
  note: string | null;
};
export type PayoutField =
  'propertyId' | 'month' | 'amount' | 'kept' | 'date' | 'paidWith' | 'checkNumber' | 'note';
export type PayoutProblems = Partial<Record<PayoutField, string>>;

export function parsePayoutInput(
  form: FormLike,
  now: Date,
): { ok: true; data: PayoutInput } | { ok: false; problems: PayoutProblems } {
  const text = (name: PayoutField) => String(form.get(name) ?? '').trim();
  const {
    day: sentOn,
    problems: found,
    ...handover
  } = readHandover(form, now, 'Enter the date you sent it.');
  const problems: PayoutProblems = { ...found };
  const propertyId = text('propertyId');
  if (!propertyId) problems.propertyId = 'Choose a property.';
  const month = text('month');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) problems.month = 'Choose a month.';
  else if (month > monthKey(new Date(now.getTime() + DAY_MS)))
    problems.month = 'This month is still to come.';
  // One digit off, like 2016 for 2026.
  else if (sentOn && sentOn.getTime() < monthStart(month).getTime() - YEAR_MS)
    problems.date = 'This is more than a year before that month.';
  const keptCents = text('kept') ? parseAmount(text('kept')) : 0;
  if (keptCents === null) problems.kept = 'Enter an amount, like 150.00.';
  const amountCents = parseAmount(text('amount'));
  if (amountCents === null || !(amountCents || keptCents))
    problems.amount = 'Enter an amount, like 1,850.00.';
  // Nothing went anywhere.
  if (amountCents === 0) delete problems.paidWith;
  if (!sentOn || amountCents === null || keptCents === null || Object.keys(problems).length)
    return { ok: false, problems };
  const sent = { propertyId, month, amountCents, keptCents, sentOn, note: handover.note };
  return {
    ok: true,
    data: amountCents ? { ...sent, ...handover } : { ...sent, paidWith: null, checkNumber: null },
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
