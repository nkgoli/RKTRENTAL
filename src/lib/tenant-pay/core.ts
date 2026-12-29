/**
 * Pure tenant-pay rules: amount-due breakdowns, receipt shaping and what things are called. Everything works on
 * integer cents from the ledger, and never touches the database or the clock.
 */
import {
  computeBalance,
  firstDueBy,
  formatUsd,
  isByHand,
  isFromDeposit,
  isLeaseRent,
  monthKey,
  onItsWay,
  rentParts,
  type ChargeKindName,
  type LedgerCharge,
  type LedgerPayment,
  type PaymentStatusName,
  type RentPart,
  type WholeRent,
} from '@/lib/ledger/core';
import { applyPayments, describeCharge, isPartRent, paymentMethod } from '@/lib/ledger/statement';
import { withRefunds } from '@/lib/ledger/with-refunds';
import { listText } from '@/lib/lease-create/format';
import { own } from '@/lib/own';
import { failureText } from '@/lib/payments/failures';
import type { PaymentMethodType } from '@/lib/providers/types';

export { formatUsd };

export type PayMethodType = PaymentMethodType;

/** "••••6789", for a method that is named beside it. */
export const lastDigits = (last4: string | null): string | null => last4 && `••••${last4}`;

const CARDS: Record<string, string> = {
  credit: 'Credit card',
  debit: 'Debit card',
  prepaid: 'Prepaid card',
};
/** What a method is called where a tenant chooses one, and which one it is: "Visa ••••4242". */
export const nameOf = ({ type, funding }: { type: PayMethodType; funding: string | null }) =>
  type === 'card' ? (own(CARDS, funding ?? undefined) ?? 'Card') : 'Bank transfer (ACH)';
export const detailOf = ({ brand, last4 }: { brand: string | null; last4: string | null }) =>
  [brand, lastDigits(last4)].filter(Boolean).join(' ');

/** "Bank transfer ••••6789" */
export const methodLabel = (type: string, last4: string | null): string =>
  `${type === 'card' ? 'Card' : 'Bank transfer'}${last4 ? ` ••••${last4}` : ''}`;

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
  if (isLeaseRent(charge))
    return `${isPartRent(charge) ? 'Prorated ' : ''}${monthLabel(charge.dueDate)} rent`;
  return charge.kind === 'LATE_FEE' ? 'Late fee' : describeCharge(charge);
}

const MONTH_OF_RENT = new RegExp(`^(${MONTHS.join('|')}) rent$`);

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
  const months = names.flatMap((name) => MONTH_OF_RENT.exec(name)?.[1] ?? []);
  if (months.length > 1 && months.length === names.length) return `${listText(months)} rent`;
  return listText(names.map((name, index) => (index ? inside(name) : name)));
}

export type DueLine = {
  chargeId: string | undefined;
  kind: ChargeKindName;
  label: string;
  /** What a month's rent is made of, where that is more than the rent. */
  parts?: RentPart[];
  dueDate: Date;
  /** More time to pay it: the last day on which it isn't late. */
  payBy: Date | null;
  /** A manager entered it, and gave it its name. */
  byHand: boolean;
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
  /** When the first of what is left was due. */
  dueDate: Date | null;
  /** The first day by which some of it is to be paid, which the pay page headlines. */
  dueBy: Date | null;
  billingMonth: string | null;
};

/**
 * Amount-due breakdown straight from the ledger, with what each payment settles there. The lease says what
 * its rent is made of.
 */
export function buildAmountDue(
  charges: LedgerCharge[],
  payments: LedgerPayment[],
  lease?: WholeRent,
): AmountDue {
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
  const lines = open.map(({ charge, ...cents }) => {
    const parts = lease ? rentParts(lease, charge) : [];
    return {
      chargeId: charge.id,
      kind: charge.kind,
      label: several && charge.kind === 'LATE_FEE' ? describeCharge(charge) : chargeLabel(charge),
      ...(parts.length && { parts }),
      dueDate: charge.dueDate,
      payBy: charge.payBy ?? null,
      byHand: isByHand(charge),
      amountCents: charge.amountCents,
      ...cents,
    };
  });
  const unpaid = left.allocations.flatMap((a) => (a.outstandingCents > 0 ? [a.charge] : []));
  const [first] = unpaid;
  return {
    lines,
    totalDueCents: left.outstandingCents,
    chargedCents: balance.chargedCents,
    paidCents: balance.paidCents,
    pendingCents: balance.pendingCents,
    creditCents: balance.creditCents,
    dueDate: first?.dueDate ?? null,
    dueBy: firstDueBy(unpaid),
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
        isLeaseRent(charge) && charge.amountCents > 0 && outstandingCents === 0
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
  /** What came in, whatever went back of it since. */
  amountCents: number;
  /** What the card cost on top. */
  cardFeeCents: number;
  status: PaymentStatusName;
  statusLabel: 'Paid' | 'On its way' | 'Failed' | 'Returned' | 'Refunded' | 'Settled';
  date: Date;
  /** "Autopay", or "Check 1042" where the manager said so. What they noted about it stays with them. */
  method?: string;
  /** Why it failed: "Not enough money". */
  reason?: string;
  /** What went back of it, the newest first. */
  refunds: {
    amountCents: number;
    cardFeeCents: number;
    /** Older refunds don't say. */
    date: Date | null;
    /** "Check 2051", where it went back outside the app. */
    method?: string;
  }[];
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
      return withRefunds(payments).map(
        ({ payment, amountCents, cardFeeCents, refunds }): Receipt => {
          const names = covered.get(payment.id ?? '');
          const counts = payment.status === 'SUCCEEDED' || payment.status === 'PENDING';
          const settled = payment.status === 'REFUNDED' && Boolean(payment.depositReturnId);
          const reason = payment.status === 'FAILED' && failureText(payment.failure);
          return {
            paymentId: payment.id,
            label: names
              ? namesOf(names)
              : counts
                ? 'Paid ahead'
                : settled
                  ? 'Security deposit'
                  : 'Payment',
            amountCents,
            cardFeeCents,
            status: payment.status,
            statusLabel: settled
              ? 'Settled'
              : payment.failure === 'returned'
                ? 'Returned'
                : STATUS_LABEL[payment.status],
            date: payment.paidAt ?? payment.createdAt ?? new Date(0),
            ...(payment.autopayRunId ||
            isFromDeposit(payment) ||
            (payment.paidWith && payment.paidWith !== 'OTHER')
              ? { method: paymentMethod(payment) }
              : {}),
            ...(reason ? { reason } : {}),
            refunds: refunds.map(({ at: date, paidWith, checkNumber, ...back }) => ({
              ...{ amountCents: back.amountCents, cardFeeCents: back.cardFeeCents, date },
              ...(paidWith && paidWith !== 'OTHER'
                ? { method: paymentMethod({ paidWith, checkNumber, providerReference: null }) }
                : {}),
            })),
          };
        },
      );
    })
    .sort((a, b) => b.date.getTime() - a.date.getTime())
    .slice(0, limit);
}
