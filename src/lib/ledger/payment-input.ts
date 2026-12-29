import { FROM_START } from '@/lib/leases/term-fields';
import { parseIsoDate, type FormLike } from '@/lib/tenants/validation';
import {
  isReservedDescription,
  monthKey,
  monthStart,
  startOfUtcDay,
  toCents,
  type Cents,
  type ChargeKindName,
  type PaidWithName,
  type RentExtra,
} from './core';
import { CHARGE_KINDS, isNumbered, PAID_WITH } from './statement';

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

/** Why something about a payment can't be saved, in words for whoever entered it. */
export class PaymentInputError extends Error {
  constructor(
    message: string,
    readonly field?: PaymentField,
  ) {
    super(message);
    this.name = 'PaymentInputError';
  }
}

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

const NOTE_LENGTH = 500;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** A day that has come. */
function readDay(
  value: string,
  now: Date,
  ask: string,
): { day: Date; problem: null } | { day: Date | null; problem: string } {
  const day = parseIsoDate(value);
  if (!day) return { day: null, problem: ask };
  // The next day has already begun further east.
  return day.getTime() > startOfUtcDay(now).getTime() + DAY_MS
    ? { day, problem: 'This date is in the future.' }
    : { day, problem: null };
}

/** When and how money changed hands outside the app, and what there is to say about it. */
function readHandover(form: FormLike, now: Date, ask: string) {
  const text = (name: string) => String(form.get(name) ?? '').trim();
  const problems: Partial<Record<'date' | 'paidWith' | 'checkNumber' | 'note', string>> = {};
  const { day, problem } = readDay(text('date'), now, ask);
  if (problem) problems.date = problem;
  const paidWith = text('paidWith') as PaidWithName;
  if (!Object.hasOwn(PAID_WITH, paidWith)) problems.paidWith = 'Choose how it was paid.';
  const checkNumber = isNumbered(paidWith) ? text('checkNumber') : '';
  if (checkNumber.length > 40) problems.checkNumber = 'Use up to 40 characters.';
  const note = text('note');
  if (note.length > NOTE_LENGTH) problems.note = `Use up to ${NOTE_LENGTH} characters.`;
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

/** What a manager enters about money that they gave back outside the app. */
export type RefundInput = {
  amountCents: Cents;
  refundedOn: Date;
  paidWith: PaidWithName;
  checkNumber: string | null;
  note: string | null;
};
export type RefundProblems = Partial<Record<Exclude<PaymentField, 'leaseId'>, string>>;

/** How much of a payment goes back, whichever way it does. */
export function parseRefundAmount(
  form: FormLike,
): { ok: true; data: Cents } | { ok: false; problems: RefundProblems } {
  const amountCents = parseDollars(String(form.get('amount') ?? ''));
  return amountCents
    ? { ok: true, data: amountCents }
    : { ok: false, problems: { amount: 'Enter an amount, like 50.00.' } };
}

export function parseRefundInput(
  form: FormLike,
  now: Date,
): { ok: true; data: RefundInput } | { ok: false; problems: RefundProblems } {
  const amount = parseRefundAmount(form);
  const {
    day: refundedOn,
    problems: found,
    ...handover
  } = readHandover(form, now, 'Enter the date it went back.');
  const problems: RefundProblems = { ...found, ...(amount.ok ? {} : amount.problems) };
  if (!amount.ok || !refundedOn || Object.keys(problems).length) return { ok: false, problems };
  return { ok: true, data: { amountCents: amount.data, refundedOn, ...handover } };
}

/** What a manager enters about a payment that the bank took back. */
export type ReturnInput = {
  returnedOn: Date;
  /** Nothing where there is no fee. */
  feeCents: Cents;
};
export type ReturnProblems = Partial<Record<'date' | 'fee', string>>;

export function parseReturnInput(
  form: FormLike,
  now: Date,
): { ok: true; data: ReturnInput } | { ok: false; problems: ReturnProblems } {
  const text = (name: keyof ReturnProblems) => String(form.get(name) ?? '').trim();
  const problems: ReturnProblems = {};
  const { day: returnedOn, problem } = readDay(text('date'), now, 'Enter the date it came back.');
  if (problem) problems.date = problem;
  const feeCents = text('fee') ? parseAmount(text('fee')) : 0;
  if (feeCents === null) problems.fee = 'Enter an amount, like 35.00.';
  if (!returnedOn || feeCents === null || problems.date) return { ok: false, problems };
  return { ok: true, data: { returnedOn, feeCents } };
}

/** What a manager writes down about an online payment. Nothing takes the note away. */
export function parseNote(
  form: FormLike,
): { ok: true; data: string | null } | { ok: false; problems: { note: string } } {
  const note = String(form.get('note') ?? '').trim();
  return note.length > NOTE_LENGTH
    ? { ok: false, problems: { note: `Use up to ${NOTE_LENGTH} characters.` } }
    : { ok: true, data: note || null };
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
  if (!MONTH.test(month)) problems.month = 'Choose a month.';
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

export type ChargeField =
  'leaseId' | 'kind' | 'date' | 'description' | 'amount' | 'payBy' | 'reason';
export type ChargeProblems = Partial<Record<ChargeField, string>>;

/** What a manager says about a charge of their own. The lease says it about the ones that it makes. */
export type OwnCharge = {
  kind: ChargeKindName;
  description: string | null;
  dueDate: Date;
};

function readOwn(form: FormLike): { own: OwnCharge | null; problems: ChargeProblems } {
  const text = (name: string) => String(form.get(name) ?? '').trim();
  const problems: ChargeProblems = {};
  const kind = text('kind') as ChargeKindName;
  if (!Object.hasOwn(CHARGE_KINDS, kind)) problems.kind = 'Choose a type.';
  const description = text('description');
  // A fee can be for anything. The others say what they are.
  if (!description && kind === 'OTHER') problems.description = 'Say what it is for.';
  if (description.length > 200) problems.description = 'Use up to 200 characters.';
  else if (isReservedDescription(description)) problems.description = 'Choose another description.';
  const dueDate = parseIsoDate(text('date'));
  if (!dueDate) problems.date = 'Enter the day it is due.';
  const own = dueDate && { kind, description: description || null, dueDate };
  return { own, problems };
}

/** A charge that a manager adds to a lease. */
export type NewChargeInput = OwnCharge & { amountCents: Cents };

export function parseNewCharge(
  form: FormLike,
): { ok: true; data: NewChargeInput } | { ok: false; problems: ChargeProblems } {
  const { own, problems } = readOwn(form);
  const amountCents = parseDollars(String(form.get('amount') ?? ''));
  if (!amountCents) problems.amount = 'Enter an amount, like 150.00.';
  if (!own || !amountCents || Object.keys(problems).length) return { ok: false, problems };
  return { ok: true, data: { ...own, amountCents } };
}

/** Why a charge is changed or goes. */
export function parseReason(
  value: unknown,
): { ok: true; data: string | null } | { ok: false; problems: ChargeProblems } {
  const reason = String(value ?? '').trim();
  return reason.length > NOTE_LENGTH
    ? { ok: false, problems: { reason: `Use up to ${NOTE_LENGTH} characters.` } }
    : { ok: true, data: reason || null };
}

/** What a manager makes of a charge. Nothing at all waives it. */
export type ChargeInput = {
  amountCents: Cents;
  reason: string | null;
  /** What else they change of one that they added. */
  own: OwnCharge | null;
  /** More time to pay one that the lease makes. */
  payBy: Date | null;
};

export function parseChargeInput(
  form: FormLike,
): { ok: true; data: ChargeInput } | { ok: false; problems: ChargeProblems } {
  const { own, problems } = form.get('kind') === null ? { own: null, problems: {} } : readOwn(form);
  const amountCents = parseAmount(String(form.get('amount') ?? ''));
  if (amountCents === null) problems.amount = 'Enter an amount, like 1,850.00.';
  const day = String(form.get('payBy') ?? '').trim();
  const payBy = day ? parseIsoDate(day) : null;
  if (day && !payBy) problems.payBy = 'Enter a valid date.';
  const reason = parseReason(form.get('reason'));
  if (!reason.ok) Object.assign(problems, reason.problems);
  if (!reason.ok || amountCents === null || Object.keys(problems).length)
    return { ok: false, problems };
  return { ok: true, data: { amountCents, reason: reason.data, own, payBy } };
}

/** What a manager says is charged with the rent of some months, or taken off it. */
export type ExtraInput = Omit<RentExtra, 'id'>;
export type ExtraField = 'leaseId' | 'name' | 'amount' | 'from' | 'until' | 'since';
export type ExtraProblems = Partial<Record<ExtraField, string>>;

const NO_MONTH = 'Choose a month.';

export function parseExtraInput(
  form: FormLike,
): { ok: true; data: ExtraInput } | { ok: false; problems: ExtraProblems } {
  const text = (name: string) => String(form.get(name) ?? '').trim();
  const problems: ExtraProblems = {};
  const name = text('name');
  if (!name) problems.name = 'Say what it is for.';
  if (name.length > 100) problems.name = 'Use up to 100 characters.';
  const cents = parseDollars(text('amount'));
  if (!cents) problems.amount = 'Enter an amount, like 50.00.';
  const [from, until] = [text('from'), text('until')];
  if (from !== FROM_START && !MONTH.test(from)) problems.from = NO_MONTH;
  // Left empty, there is no end to it.
  if (until && !MONTH.test(until)) problems.until = NO_MONTH;
  if (!cents || Object.keys(problems).length) return { ok: false, problems };
  return {
    ok: true,
    data: {
      name,
      cents: text('way') === 'discount' ? -cents : cents,
      from: from === FROM_START ? null : from,
      until: until || null,
    },
  };
}

/** Since which month something else counts. Null for all along, where nobody was asked. */
export function parseSince(
  form: FormLike,
): { ok: true; data: string | null } | { ok: false; problems: ExtraProblems } {
  const since = String(form.get('since') ?? FROM_START).trim();
  if (since === FROM_START) return { ok: true, data: null };
  return MONTH.test(since)
    ? { ok: true, data: since }
    : { ok: false, problems: { since: NO_MONTH } };
}
