/**
 * What becomes of the deposit once its tenants have left, in cents. What is held is all of their money
 * that paid for nothing: the deposit, and what they had paid ahead. Unpaid rent, fees and deductions
 * come out of it, and the rest goes back. Nothing here reads the database or the clock.
 */
import type { Side } from '@/lib/auth/person';
import { shortDay, usd } from '@/lib/homes/look';
import {
  isReservedDescription,
  isSettled,
  owedCharges,
  settle,
  type Cents,
  type LedgerCharge,
  type LedgerPayment,
  type PaidWithName,
} from '@/lib/ledger/core';
import { parseDollars } from '@/lib/ledger/payment-input';
import { describeCharge, isNumbered, PAID_WITH, paymentMethod } from '@/lib/ledger/statement';
import { parseIsoDate, type FormLike } from '@/lib/tenants/validation';

/** What somebody can read and do something about, and the field it is about. */
export class DepositError extends Error {
  constructor(
    message: string,
    readonly field?: 'date' | 'sentOn',
  ) {
    super(message);
  }
}

/** One lease of their stay, with its ledger. */
export type StayLedger = Parameters<typeof owedCharges>[0] & {
  id: string;
  charges: LedgerCharge[];
  payments: LedgerPayment[];
};

export type Line = {
  name: string;
  cents: Cents;
  /** YYYY-MM-DD, of what had to be paid by then. */
  due?: string;
  /** What had been asked for, where less than that came in. */
  of?: Cents;
};
export type Deduction = { id: string; what: string; cents: Cents };

export type Account = {
  /** What is held of their money, by what it is. */
  held: Line[];
  unpaid: Line[];
  /** What is held in all, and what comes off it: unpaid charges and deductions. */
  inHand: Cents;
  owing: Cents;
  back: Cents;
  /** What the money doesn't reach for. */
  short: Cents;
  kept: Cents;
  /** Money that is still on its way. */
  coming: Cents;
  /** The ledger knows of no deposit, so somebody has to say what is held. */
  typed: boolean;
};

export type Extra = {
  /** The deposit, where the ledger knows of none. */
  heldCents: Cents;
  interestCents: Cents;
  deductions: readonly Pick<Deduction, 'cents'>[];
};

export const PAID_AHEAD = 'Paid ahead';
export const BACK_BEFORE = 'Given back before';
export const INTEREST = 'Interest';
const DEPOSIT = 'Security deposit';

const sum = (all: readonly { cents: Cents }[]) =>
  all.reduce((total, { cents }) => total + cents, 0);
const over = ({ status }: StayLedger) => status === 'ENDED' || status === 'TERMINATED';
const DAY_MS = 86_400_000;
export const isoDay = (date: Date) => date.toISOString().slice(0, 10);

/** What each payment of a lease paid for nothing with, and what nothing paid for. */
function standing(lease: StayLedger, now: Date) {
  const charges = owedCharges(lease, lease.charges, lease.payments).filter(
    // While they live there, what comes due later isn't owed yet.
    ({ dueDate }) => over(lease) || dueDate <= now,
  );
  const spent = new Map<string, Cents>();
  const deposits: Line[] = [];
  const unpaid: Line[] = [];
  let backBefore = 0;
  for (const [charge, parts] of settle(charges, lease.payments)) {
    if (isSettled(charge)) continue;
    const paid = sum(parts);
    if (charge.kind === 'DEPOSIT') {
      const returned = charge.returnedCents ?? 0;
      backBefore += returned;
      const asked = charge.amountCents + returned;
      // One that was let go is none.
      if (!asked) continue;
      deposits.push({
        name: describeCharge(charge),
        cents: paid + returned,
        ...(paid + returned < asked && { of: asked }),
      });
      continue;
    }
    for (const { payment, cents } of parts)
      spent.set(payment.id!, (spent.get(payment.id!) ?? 0) + cents);
    if (paid < charge.amountCents)
      unpaid.push({
        name: describeCharge(charge),
        cents: charge.amountCents - paid,
        due: isoDay(charge.dueDate),
      });
  }
  const hands = lease.payments
    .filter(({ status }) => status === 'SUCCEEDED')
    .map(({ id, amountCents }) => ({
      id: id!,
      cents: amountCents - (spent.get(id!) ?? 0),
      whole: !spent.get(id!),
    }))
    .filter(({ cents }) => cents > 0);
  return { deposits, backBefore, unpaid, hands, inHand: sum(hands), open: sum(unpaid) };
}

/** Of two deposits, or a deposit and what was added to it, one line for each name. */
function byName(lines: Line[]): Line[] {
  const names = Map.groupBy(lines, ({ name }) => name);
  return [...names].map(([name, same]) => {
    const [cents, asked] = [sum(same), same.reduce((all, one) => all + (one.of ?? one.cents), 0)];
    return { name, cents, ...(cents < asked && { of: asked }) };
  });
}

const hasDeposit = (stay: readonly StayLedger[]) =>
  stay.some(({ charges }) => charges.some(({ kind }) => kind === 'DEPOSIT'));

/** How a stay's money stands: the leases of one stay, the oldest first. */
export function accountOf(
  stay: readonly StayLedger[],
  { heldCents, interestCents, deductions }: Extra,
  now: Date,
): Account {
  const all = stay.map((lease) => standing(lease, now));
  const typed = !hasDeposit(stay);
  const onLedger = all.reduce((total, { inHand }) => total + inHand, 0);
  const deposits = byName(all.flatMap((lease) => lease.deposits));
  const backBefore = all.reduce((total, lease) => total + lease.backBefore, 0);
  const ahead = onLedger - (sum(deposits) - backBefore);
  const held = [
    ...(typed ? [{ name: DEPOSIT, cents: heldCents }] : deposits),
    ...(backBefore ? [{ name: BACK_BEFORE, cents: -backBefore }] : []),
    ...(ahead ? [{ name: PAID_AHEAD, cents: ahead }] : []),
    ...(interestCents ? [{ name: INTEREST, cents: interestCents }] : []),
  ];
  const unpaid = all.flatMap((lease) => lease.unpaid);
  const [inHand, owing] = [sum(held), sum(unpaid) + sum(deductions)];
  return {
    held,
    unpaid,
    inHand,
    owing,
    back: Math.max(0, inHand - owing),
    short: Math.max(0, owing - inHand),
    kept: Math.min(inHand, owing),
    coming: stay.reduce(
      (total, { payments }) =>
        payments.reduce((all, p) => (p.status === 'PENDING' ? all + p.amountCents : all), total),
      0,
    ),
    typed,
  };
}

export type Settlement = {
  /** Payments that were held as a whole, and the parts of others that were. */
  whole: string[];
  parts: { paymentId: string; cents: Cents }[];
  /** What is kept, on the leases it pays for, the oldest first. */
  kept: { leaseId: string; cents: Cents }[];
};

/**
 * What the ledger says of it once it is settled. Nothing is held any more, and what is kept has paid
 * what was owed, as far as it goes. The deductions are charged to the last lease.
 */
export function settlementOf(stay: readonly StayLedger[], extra: Extra, now: Date): Settlement {
  const all = stay.map((lease) => ({ id: lease.id, ...standing(lease, now) }));
  let left = accountOf(stay, extra, now).kept;
  const kept = all.flatMap(({ id, open }, index) => {
    const owed = open + (index === all.length - 1 ? sum(extra.deductions) : 0);
    const cents = Math.min(left, owed);
    left -= cents;
    return cents ? { leaseId: id, cents } : [];
  });
  const hands = all.flatMap(({ hands: own }) => own);
  return {
    whole: hands.flatMap(({ id, whole }) => (whole ? id : [])),
    parts: hands.flatMap(({ id, cents, whole }) => (whole ? [] : { paymentId: id, cents })),
    kept,
  };
}

/**
 * The leases whose deposit is settled together with that of one of them. Once a statement was sent for
 * a lease, whatever follows it begins anew.
 */
export function partOf<T extends { id: string }>(
  stay: readonly T[],
  sent: ReadonlySet<string>,
  leaseId: string,
): T[] {
  const at = stay.findIndex(({ id }) => id === leaseId);
  if (at < 0) return [];
  const from = stay.findLastIndex(({ id }, index) => index < at && sent.has(id)) + 1;
  const until = stay.findIndex(({ id }, index) => index >= at && sent.has(id));
  return stay.slice(from, until < 0 ? undefined : until + 1);
}

/** How the money went back. */
export type Paid = {
  with: PaidWithName;
  checkNumber: string | null;
  /** YYYY-MM-DD */
  on: string;
};
/** "Check 1042" */
export const howPaid = ({ with: paidWith, checkNumber }: Paid): string =>
  paymentMethod({ paidWith, checkNumber, providerReference: null });

/** What is sent, and kept as it was then. */
export type Statement = Omit<Account, 'coming' | 'typed'> & {
  version: 1;
  home: string;
  address: string;
  tenants: string[];
  landlord: string;
  replyTo: string | null;
  /** A few words of the landlord's own. Missing in the first ones that were sent. */
  note?: string | null;
  /** Null for the home they lived in. */
  sendTo: string | null;
  /** Their first and last day, YYYY-MM-DD. */
  from: string;
  until: string;
  deductions: (Deduction & { room: string | null })[];
  paid: Paid | null;
};

/** A deposit in a list, and on the pages of those it is for. */
export type DepositLine = {
  leaseId: string;
  who: string[];
  /** The day they left, YYYY-MM-DD; null while nobody knows. */
  left: string | null;
  /** By when it has to be back. */
  due: string | null;
  /** What is held, or what went back once it was sent. */
  cents: Cents;
  /** What they still owe after that. */
  short: Cents;
  /** The day it went out. */
  sent: string | null;
};

/** How far it is: the day it is due by, or what became of it. */
export const depositState = ({ due, cents, short, sent }: DepositLine, today: string): string => {
  if (short) return `${usd(short)} still owed`;
  if (sent) return cents ? `${usd(cents)} returned` : 'Settled';
  return due ? `Due ${shortDay(due, today)}` : `${usd(cents)} held`;
};

export const depositPath = (side: Side, leaseId: string): string =>
  side === 'LANDLORD'
    ? `/leases/${leaseId}/deposit`
    : `/deposit?lease=${encodeURIComponent(leaseId)}`;

// ------------------------------------------------------------------------------------------ typed

export const WHAT_LENGTH = 120;
export const ADDRESS_LENGTH = 300;
export const NOTE_LENGTH = 1_000;
export const MOST_DEDUCTIONS = 60;

type Parsed<Data, Problems> = { ok: true; data: Data } | { ok: false; problems: Problems };
const textOf = (form: FormLike, name: string) => String(form.get(name) ?? '').trim();

export type DeductionInput = { what: string; cents: Cents; roomId: string | null };
export type DeductionProblems = Partial<Record<'what' | 'amount' | 'room', string>>;

export function parseDeduction(form: FormLike): Parsed<DeductionInput, DeductionProblems> {
  const problems: DeductionProblems = {};
  const what = textOf(form, 'what').replace(/\s+/g, ' ');
  if (!what) problems.what = 'Say what it is for.';
  else if (what.length > WHAT_LENGTH) problems.what = `Use up to ${WHAT_LENGTH} characters.`;
  // The ledger knows its own charges by words like "rent:".
  else if (isReservedDescription(what)) problems.what = 'Use other words.';
  const cents = parseDollars(textOf(form, 'amount'));
  if (!cents) problems.amount = 'Enter an amount, like 180.00.';
  if (!cents || Object.keys(problems).length) return { ok: false, problems };
  return { ok: true, data: { what, cents, roomId: textOf(form, 'room') || null } };
}

function parseLines(value: unknown, most: number): string | null {
  const lines = String(value ?? '')
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const text = lines.join('\n');
  if (text.length > most) throw new DepositError(`Use up to ${most} characters.`);
  return text || null;
}
/** An address as somebody types it, on one line or on several. */
export const parseAddress = (value: unknown) => parseLines(value, ADDRESS_LENGTH);
export const parseNote = (value: unknown) => parseLines(value, NOTE_LENGTH);

/** By when the landlord says it has to be back; null to go by the lease and the law again. */
export function parseDue(value: unknown): Date | null {
  const text = String(value ?? '').trim();
  const day = parseIsoDate(text);
  if (text && !day) throw new DepositError('Enter a valid date.');
  return day;
}

export type PaidProblems = Partial<Record<'paidWith' | 'checkNumber' | 'date', string>>;

/** The next day has already begun further east. */
const isAhead = (day: Date, now: Date) => day.getTime() > now.getTime() + DAY_MS;

export function parsePaid(form: FormLike, now: Date): Parsed<Paid, PaidProblems> {
  const problems: PaidProblems = {};
  const paidWith = textOf(form, 'paidWith') as PaidWithName;
  if (!Object.hasOwn(PAID_WITH, paidWith)) problems.paidWith = 'Choose how you pay it.';
  const checkNumber = isNumbered(paidWith) ? textOf(form, 'checkNumber') : '';
  if (checkNumber.length > 40) problems.checkNumber = 'Use up to 40 characters.';
  const on = parseIsoDate(textOf(form, 'date'));
  if (!on) problems.date = 'Enter the date you pay it.';
  else if (isAhead(on, now)) problems.date = 'This date is in the future.';
  if (!on || Object.keys(problems).length) return { ok: false, problems };
  return { ok: true, data: { with: paidWith, checkNumber: checkNumber || null, on: isoDay(on) } };
}

/** How a statement goes out, and the money with it. */
export type Sending = {
  /** The tenants get it by email. */
  email: boolean;
  /** Null where nothing goes back. */
  paid: Paid | null;
  /** YYYY-MM-DD, of one that went out before it was written down here. */
  sentOn: string | null;
};
export type SendingProblems = PaidProblems & { sentOn?: string };

export function parseSending(form: FormLike, now: Date): Parsed<Sending, SendingProblems> {
  const email = form.get('email') === 'on';
  // Only the fields that were there: without money there is nothing to say about it.
  const paid = form.get('date') == null ? null : parsePaid(form, now);
  const problems: SendingProblems = paid && !paid.ok ? { ...paid.problems } : {};
  const day = email || form.get('sentOn') == null ? null : textOf(form, 'sentOn');
  const sent = day === null ? null : parseIsoDate(day);
  if (day !== null && !sent) problems.sentOn = 'Enter the date you sent it.';
  else if (sent && isAhead(sent, now)) problems.sentOn = 'This date is in the future.';
  if ((paid && !paid.ok) || Object.keys(problems).length) return { ok: false, problems };
  return { ok: true, data: { email, paid: paid && paid.data, sentOn: sent && isoDay(sent) } };
}
