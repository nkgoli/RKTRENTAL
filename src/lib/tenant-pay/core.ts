/**
 * Pure tenant-pay rules: provider-token safety, card-fee math, amount-due breakdowns and
 * receipt shaping. Everything works on integer cents from the ledger, never touches the
 * database or the clock, and never sees a card or bank account number.
 */
import {
  computeBalance,
  formatUsd,
  monthKey,
  onItsWay,
  type ChargeKindName,
  type LedgerCharge,
  type LedgerPayment,
  type PaymentStatusName,
} from '@/lib/ledger/core';
import { applyPayments, describeCharge, isPartRent, paymentMethod } from '@/lib/ledger/statement';
import { listText } from '@/lib/lease-create/format';

export { formatUsd };

/** Card processing fee passed to the tenant when the org passes fees on: 2.9% of the payment. */
export const CARD_FEE_BPS = 290;

export function cardFeeCents(amountCents: number, passFees: boolean): number {
  if (!passFees || amountCents <= 0) return 0;
  return Math.round((amountCents * CARD_FEE_BPS) / 10_000);
}

export type PayMethodType = 'card' | 'ach';

/** "••••6789", for a method that is named beside it. */
export const lastDigits = (last4: string | null): string | null => last4 && `••••${last4}`;

/** "Bank transfer ••••6789" */
export const methodLabel = (type: string, last4: string | null): string =>
  `${type === 'card' ? 'Card' : 'Bank transfer'}${last4 ? ` ••••${last4}` : ''}`;

/**
 * Stand-ins for provider-hosted fields in development. In production these tokens come from
 * Stripe Elements / Plaid Link; the mock values let the whole flow run without real details.
 * Only the trailing digits are ever displayed, as PaymentMethod.last4.
 */
export const MOCK_TOKENS: Record<PayMethodType, { token: string; label: string; detail: string }> =
  {
    ach: {
      token: 'tok_mock_bank_6789',
      label: 'Bank transfer (ACH)',
      detail: 'Mock bank ••••6789',
    },
    card: { token: 'tok_mock_card_4242', label: 'Card', detail: 'Mock card ••••4242' },
  };

const looksLikeAccountNumber = (value: string) => /^\d{9,19}$/.test(value.replace(/[\s-]/g, ''));

/**
 * Accepts only provider-issued tokens. A raw card or account number is rejected outright so
 * it can never be stored, logged through this path, or sent onward as if it were a token.
 */
export function validateProviderToken(
  token: string,
  type: PayMethodType,
): { token: string; last4: string } {
  const value = token.trim();
  if (looksLikeAccountNumber(value))
    throw new Error('Enter card or bank details in the provider fields, not as a token');
  if (!/^tok_[A-Za-z0-9_]+$/.test(value) && !/^pm_[A-Za-z0-9_]+$/.test(value))
    throw new Error('Provider-issued payment token required');
  if (type !== 'card' && type !== 'ach') throw new Error('Choose card or bank transfer');
  const digits = value.replace(/\D/g, '');
  return { token: value, last4: digits.slice(-4) || '••••' };
}

/** What somebody typed, "1,850.50", in cents; 0 where that is no amount. */
export function parseAmountCents(value: string): number {
  const cleaned = value.replace(/[$,\s]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return 0;
  const [dollars, fraction = ''] = cleaned.split('.');
  return Number(dollars) * 100 + Number(fraction.padEnd(2, '0'));
}

export function validatePayAmount(amountCents: number, totalDueCents: number): number {
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0)
    throw new Error('Enter an amount greater than zero');
  if (totalDueCents <= 0) throw new Error('Nothing is due right now');
  if (amountCents > totalDueCents) throw new Error('Amount is more than the amount due');
  return amountCents;
}

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export function monthLabel(date: Date): string {
  return MONTHS[date.getUTCMonth()] ?? '';
}

/** "Oct 1", and "Oct 1, 2025" when that is not this year. */
export function dayLabel(date: Date, now: Date): string {
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: date.getUTCFullYear() === now.getUTCFullYear() ? undefined : 'numeric',
    timeZone: 'UTC',
  });
}

export function monthYearLabel(date: Date): string {
  return `${monthLabel(date)} ${date.getUTCFullYear()}`;
}

export function chargeLabel(charge: LedgerCharge): string {
  if (charge.kind === 'RENT')
    return `${isPartRent(charge) ? 'Prorated ' : ''}${monthLabel(charge.dueDate)} rent`;
  return charge.kind === 'LATE_FEE' ? 'Late fee' : describeCharge(charge);
}

/**
 * "December rent, late fee, and January rent", or "December and January rent" when it is nothing but
 * rent; of many, the first and how many more.
 */
export function namesOf(labels: string[]): string {
  const names = [...new Set(labels)];
  // The app's own words go on in small letters. What somebody typed stays as it is.
  const inside = (name: string) =>
    /^(Late fee|Security deposit|Pet deposit|Move-in fee|Fee|Prorated .*)$/.test(name)
      ? name[0].toLowerCase() + name.slice(1)
      : name;
  if (names.length > 3) return `${names[0]} and ${names.length - 1} more`;
  const months = names.flatMap((name) => /^(?!Prorated )(.+) rent$/.exec(name)?.[1] ?? []);
  if (months.length > 1 && months.length === names.length) return `${listText(months)} rent`;
  return listText(names.map((name, index) => (index ? inside(name) : name)));
}

export type DueLine = {
  chargeId: string | undefined;
  kind: ChargeKindName;
  label: string;
  dueDate: Date;
  amountCents: number;
  paidCents: number;
  outstandingCents: number;
  /** What is left once the money on its way has arrived. */
  leftCents: number;
};

export type AmountDue = {
  /** What isn't paid yet, also where the money for it is on its way. */
  lines: DueLine[];
  /** What is left to pay besides what is on its way: nobody is asked for that again. */
  totalDueCents: number;
  chargedCents: number;
  paidCents: number;
  /** On its way from a bank. */
  pendingCents: number;
  creditCents: number;
  /** When the first of what is left was due; the date the pay page headlines. */
  dueDate: Date | null;
  billingMonth: string | null;
};

/** Amount-due breakdown straight from the ledger, with what each payment settles there. */
export function buildAmountDue(charges: LedgerCharge[], payments: LedgerPayment[]): AmountDue {
  const balance = computeBalance(charges, payments);
  // The same charges in the same order.
  const left = computeBalance(charges, onItsWay(payments));
  const open = balance.allocations
    .map((allocation, index) => ({
      ...allocation,
      leftCents: left.allocations[index].outstandingCents,
    }))
    .filter(({ outstandingCents }) => outstandingCents > 0);
  // More than one is told apart by its month.
  const several = open.filter(({ charge }) => charge.kind === 'LATE_FEE').length > 1;
  const lines = open.map(({ charge, ...cents }) => ({
    chargeId: charge.id,
    kind: charge.kind,
    label: several && charge.kind === 'LATE_FEE' ? describeCharge(charge) : chargeLabel(charge),
    dueDate: charge.dueDate,
    amountCents: charge.amountCents,
    ...cents,
  }));
  const first = left.allocations.find((a) => a.outstandingCents > 0)?.charge;
  return {
    lines,
    totalDueCents: left.outstandingCents,
    chargedCents: balance.chargedCents,
    paidCents: balance.paidCents,
    pendingCents: balance.pendingCents,
    creditCents: balance.creditCents,
    dueDate: first?.dueDate ?? null,
    billingMonth: first ? monthKey(first.dueDate) : null,
  };
}

/** A lease's charges and what was paid on it. */
export type Ledger = { charges: LedgerCharge[]; payments: LedgerPayment[] };

/** The last rent that is paid for, or will be once the money for it has arrived. */
export function lastRentPaid(ledgers: Ledger[]): { dueDate: Date; way: boolean } | null {
  const paid = ledgers.flatMap(({ charges, payments }) => {
    const arrived = computeBalance(charges, payments).allocations;
    return computeBalance(charges, onItsWay(payments)).allocations.flatMap(
      ({ charge, outstandingCents }, index) =>
        charge.kind === 'RENT' && charge.amountCents > 0 && outstandingCents === 0
          ? [{ dueDate: charge.dueDate, way: arrived[index].outstandingCents > 0 }]
          : [],
    );
  });
  return paid.sort((a, b) => b.dueDate.getTime() - a.dueDate.getTime())[0] ?? null;
}

export type Receipt = {
  paymentId: string | undefined;
  /** What it paid for. */
  label: string;
  amountCents: number;
  status: PaymentStatusName;
  statusLabel: 'Paid' | 'On its way' | 'Failed' | 'Refunded';
  date: Date;
  /** "Autopay", or "Check 1042" where the manager said so. What they noted about it stays with them. */
  method?: string;
};

const STATUS_LABEL: Record<PaymentStatusName, Receipt['statusLabel']> = {
  SUCCEEDED: 'Paid',
  PENDING: 'On its way',
  FAILED: 'Failed',
  REFUNDED: 'Refunded',
};

/** Recent receipts of all their leases, newest first, each named after what it paid for. */
export function buildReceipts(ledgers: Ledger[], limit = 6): Receipt[] {
  return ledgers
    .flatMap(({ charges, payments }) => {
      const covered = new Map<string, string[]>();
      for (const [charge, parts] of applyPayments(charges, onItsWay(payments)))
        for (const { paymentId } of parts)
          covered.set(paymentId, [...(covered.get(paymentId) ?? []), chargeLabel(charge)]);
      return payments.map((payment): Receipt => {
        const names = covered.get(payment.id ?? '');
        const counts = payment.status === 'SUCCEEDED' || payment.status === 'PENDING';
        return {
          paymentId: payment.id,
          label: names ? namesOf(names) : counts ? 'Paid ahead' : 'Payment',
          amountCents: payment.amountCents,
          status: payment.status,
          statusLabel: STATUS_LABEL[payment.status],
          date: payment.paidAt ?? payment.createdAt ?? new Date(0),
          ...(payment.autopayRunId || (payment.paidWith && payment.paidWith !== 'OTHER')
            ? { method: paymentMethod(payment) }
            : {}),
        };
      });
    })
    .sort((a, b) => b.date.getTime() - a.date.getTime())
    .slice(0, limit);
}
