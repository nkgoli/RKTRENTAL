import type { BadgeTone } from '@/components/ui/Badge';
import { dateFormat } from '@/lib/date-format';
import type {
  LastPayment,
  PaymentHistoryEntry,
  PaymentRefund,
  StatementRow,
  StatementStatus,
} from '@/lib/ledger';
import { dayOf, type ChargeKindName, type RentPart } from '@/lib/ledger/core';
import { formatMoney } from '@/lib/ledger/statement';

/** What the form for a charge begins with. */
export type ChargeEntry = {
  /** Its id, or the key of rent that is still to come. */
  id: string;
  /** Everything about it, so that nobody changes one that was changed since. */
  was: string;
  /** Added by a manager, not by the lease. */
  byHand: boolean;
  kind: ChargeKindName;
  /** What a manager called it. */
  name: string | null;
  /** YYYY-MM-DD, both. */
  dueOn: string;
  payBy: string | null;
};

/** Serializable Rent ledger row shared by the lease, unit and property Payments views. */
export type LedgerRowView = {
  key: string;
  type: string;
  description: string;
  dateLabel: string;
  /** Until when it can be paid, where that is later than it is due. */
  payByLabel?: string;
  amountCents: number;
  /** The rent in it, and each thing that is charged with it or taken off it. */
  parts?: RentPart[];
  /** What it was before a manager changed it. */
  originalCents?: number;
  /** Set for one that can be changed. */
  edit?: ChargeEntry;
  paidCents: number;
  /** Given back of a deposit once the lease was over. */
  returnedCents?: number;
  balanceCents: number;
  status: StatementStatus;
  derived: boolean;
  applied: { id: string; amountCents: number; dateLabel: string; method: string }[];
  /** "2026-08": the due month, used to name a folded run of settled months. */
  month?: string;
};

export type LastPaymentView = { dateLabel: string; amountCents: number } | null;

/** What went back of a payment, as shown beneath it. */
export type RefundView = Omit<PaymentRefund, 'date'> & {
  /** Older refunds don't say. */
  dateLabel: string | null;
};

/** One payment on a lease as shown in its payment history. */
export type PaymentView = Omit<
  PaymentHistoryEntry,
  'date' | 'refunds' | 'returned' | 'appliedCents'
> & {
  dateLabel: string;
  refunds: RefundView[];
  /** The bank took it back. */
  returned: (NonNullable<PaymentHistoryEntry['returned']> & { dateLabel: string | null }) | null;
  /** What is left of it and not applied to any listed charge: credit on the lease. */
  creditCents: number;
};

export const PAYMENT_PILL: Record<PaymentView['status'], { tone: BadgeTone; label: string }> = {
  SUCCEEDED: { tone: 'success', label: 'Received' },
  PENDING: { tone: 'info', label: 'Pending' },
  FAILED: { tone: 'danger', label: 'Failed' },
  REFUNDED: { tone: 'neutral', label: 'Refunded' },
};

/** Of a deposit, what was held is settled, and what paid for something is kept. */
export function paymentPill({
  status,
  ofDeposit,
  returned,
}: Pick<PaymentView, 'status' | 'ofDeposit' | 'returned'>) {
  const pill = PAYMENT_PILL[status];
  if (returned) return { ...pill, label: 'Returned' };
  return ofDeposit ? { ...pill, label: status === 'REFUNDED' ? 'Settled' : 'Kept' } : pill;
}

export const STATUS_PILL: Record<StatementStatus, { tone: BadgeTone; label: string }> = {
  PAID: { tone: 'success', label: 'Paid' },
  PARTIAL: { tone: 'warning', label: 'Partially paid' },
  // Late always means unpaid past the lease's grace period.
  LATE: { tone: 'danger', label: 'Late · past grace' },
  DUE: { tone: 'neutral', label: 'Due' },
  SCHEDULED: { tone: 'neutral', label: 'Scheduled' },
  RETURNED: { tone: 'neutral', label: 'Returned' },
  SETTLED: { tone: 'neutral', label: 'Settled' },
  WAIVED: { tone: 'neutral', label: 'Waived' },
};

/** A deposit's statement says what became of it. */
export const isOver = ({ status }: Pick<LedgerRowView, 'status'>) =>
  status === 'RETURNED' || status === 'SETTLED' || status === 'WAIVED';
export const isSettled = (row: Pick<LedgerRowView, 'status'>) =>
  row.status === 'PAID' || isOver(row);

export const ledgerDate = dateFormat({ month: 'short', day: 'numeric', year: 'numeric' });

/** Rows newest first, the order of the preferred lease Rent ledger. */
export const toLedgerRows = (rows: StatementRow[]): LedgerRowView[] =>
  rows
    .map((row) => ({
      key: row.key,
      type: row.typeLabel,
      description: row.description,
      dateLabel: ledgerDate(row.dueDate),
      ...(row.payBy ? { payByLabel: ledgerDate(row.payBy) } : {}),
      amountCents: row.amountCents,
      ...(row.parts.length ? { parts: row.parts } : {}),
      ...(row.originalCents === null ? {} : { originalCents: row.originalCents }),
      // What went back of a deposit is changed by its refund.
      ...(row.chargeId && row.status !== 'RETURNED'
        ? {
            edit: {
              id: row.chargeId,
              was: row.stamp,
              byHand: row.byHand,
              kind: row.kind,
              name: row.name,
              dueOn: dayOf(row.dueDate),
              payBy: row.payBy && dayOf(row.payBy),
            },
          }
        : {}),
      paidCents: row.paidCents,
      ...(row.returnedCents ? { returnedCents: row.returnedCents } : {}),
      balanceCents: row.balanceCents,
      status: row.status,
      derived: row.derived,
      applied: row.applied.map((a) => ({
        id: a.paymentId,
        amountCents: a.amountCents,
        dateLabel: a.date ? ledgerDate(a.date) : 'unknown date',
        method: a.method,
      })),
      month: row.dueDate.toISOString().slice(0, 7),
    }))
    .reverse();

/** Date the charge was fully settled: the last payment applied to a paid row. */
export const paidDateLabel = (row: Pick<LedgerRowView, 'status' | 'applied'>) =>
  row.status === 'PAID' ? row.applied.at(-1)?.dateLabel : undefined;

const monthOnly = dateFormat({ month: 'long' });
const monthAndYear = dateFormat({ month: 'long', year: 'numeric' });
const monthName = (month: string, withYear: boolean) =>
  (withYear ? monthAndYear : monthOnly)(new Date(`${month}-01T00:00:00Z`));

/** "January – August 2026", "December 2025 – February 2026" or "March 2026". */
export function monthRangeLabel(first: string, last: string): string {
  if (first === last) return monthName(first, true);
  const sameYear = first.slice(0, 4) === last.slice(0, 4);
  return `${monthName(first, !sameYear)} – ${monthName(last, true)}`;
}

/** "January 16 – 31, 2027", or "January 26 – February 19, 2027" from one month to the next. */
export function dayRangeLabel(first: Date, last: Date): string {
  const day = (date: Date, options: Intl.DateTimeFormatOptions) =>
    date.toLocaleDateString('en-US', { day: 'numeric', timeZone: 'UTC', ...options });
  const sameYear = first.getUTCFullYear() === last.getUTCFullYear();
  const sameMonth = sameYear && first.getUTCMonth() === last.getUTCMonth();
  const from = day(first, { month: 'long', ...(sameYear ? {} : { year: 'numeric' }) });
  if (first.getTime() === last.getTime()) return `${from}, ${last.getUTCFullYear()}`;
  return `${from} – ${sameMonth ? day(last, {}) : day(last, { month: 'long' })}, ${last.getUTCFullYear()}`;
}

export type SettledRun = {
  rows: LedgerRowView[];
  /** "January – August 2026 · 8 rent charges · all paid", or "all settled" where one was waived or returned. */
  label: string;
};

/**
 * Folds the oldest run of fully paid charges (rows are newest first) so open, upcoming and the most
 * recent paid charge stay in view. Nothing is folded unless at least two older paid rows remain.
 */
export function foldSettledRows(rows: LedgerRowView[]): {
  visible: LedgerRowView[];
  settled: SettledRun | null;
} {
  let start = rows.length;
  while (start > 0 && isSettled(rows[start - 1])) start -= 1;
  // Keep the newest paid charge of the run visible as recent context.
  const from = start + 1;
  const folded = rows.slice(from);
  if (folded.length < 2) return { visible: rows, settled: null };
  const months = folded.map((r) => r.month).filter((m): m is string => Boolean(m));
  const range = months.length
    ? monthRangeLabel(months.at(-1)!, months[0])
    : `${folded.at(-1)!.dateLabel} – ${folded[0].dateLabel}`;
  const types = new Set(folded.map((r) => r.type));
  const noun = types.size === 1 ? `${[...types][0].toLowerCase()} charges` : 'charges';
  return {
    visible: rows.slice(0, from),
    settled: {
      rows: folded,
      label: `${range} · ${folded.length} ${noun} · all ${
        folded.every((r) => r.status === 'PAID') ? 'paid' : 'settled'
      }`,
    },
  };
}

/** What is due on the next day that anything is: at a move-in, a deposit and a fee as well as rent. */
export function nextCharges(rows: LedgerRowView[]): LedgerRowView[] {
  const scheduled = rows.filter((r) => r.status === 'SCHEDULED');
  return scheduled.filter((r) => r.dateLabel === scheduled.at(-1)?.dateLabel);
}

/**
 * A short excerpt for a lease summary: every open charge (late, due, partially paid), what is due
 * next and the most recent paid charge, newest first.
 */
export function recentLedgerRows(rows: LedgerRowView[], limit = 4): LedgerRowView[] {
  const open = rows.filter((r) => !isSettled(r) && r.status !== 'SCHEDULED');
  const paid = rows.find((r) => r.status === 'PAID');
  // Open charges are never dropped, nor is one day's sum shown in part; the rest fills what is left.
  const keep = new Set(open);
  for (const some of [nextCharges(rows), paid ? [paid] : []])
    if (keep.size < limit) for (const row of some) keep.add(row);
  return rows.filter((r) => keep.has(r));
}

export const toPaymentView = ({
  date,
  refunds,
  returned,
  appliedCents,
  ...payment
}: PaymentHistoryEntry): PaymentView => ({
  ...payment,
  dateLabel: date ? ledgerDate(date) : 'Unknown date',
  refunds: refunds.map(({ date: day, ...refund }) => ({
    ...refund,
    dateLabel: day && ledgerDate(day),
  })),
  returned: returned && {
    ...returned,
    dateLabel: returned.on && ledgerDate(new Date(returned.on)),
  },
  creditCents: payment.leftCents > 0 ? payment.leftCents - appliedCents : 0,
});
export const toPaymentViews = (payments: PaymentHistoryEntry[]) => payments.map(toPaymentView);

/** Which payment a form is about: "$1,850.00 · Check 1042 · Dec 3, 2026" */
export const paymentLine = ({
  amountCents,
  reference,
  dateLabel,
}: Pick<PaymentView, 'amountCents' | 'reference' | 'dateLabel'>) =>
  [formatMoney(amountCents), reference, dateLabel].join(' · ');

export const toLastPayment = (last: LastPayment | null): LastPaymentView =>
  last && { dateLabel: ledgerDate(last.date), amountCents: last.amountCents };
