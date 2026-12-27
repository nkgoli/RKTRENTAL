import { isRefundByHand } from './acts';
import { refundedFrom, type Cents, type LedgerPayment, type PaidWithName } from './core';

/** What went back of a payment at one time. */
export type WentBack = {
  /** The row that says so. Of a payment that is gone altogether, the last time is on its own. */
  id: string | undefined;
  amountCents: Cents;
  cardFeeCents: Cents;
  /** Older refunds don't say. */
  at: Date | null;
  /** How, where a manager gave it back outside the app. */
  paidWith: PaidWithName | null;
  checkNumber: string | null;
  note: string | null;
  /** A manager wrote it down, and can put it right. */
  byHand: boolean;
};

/** A payment as it came in, and what went back of it since, the newest first. */
export type WithRefunds = {
  payment: LedgerPayment;
  amountCents: Cents;
  cardFeeCents: Cents;
  refunds: WentBack[];
};

/** The payments of a lease as they came in. Its ledger has a row for each part that went back. */
export function withRefunds(payments: LedgerPayment[]): WithRefunds[] {
  const parts = new Map<string, LedgerPayment[]>();
  for (const row of payments) {
    const of = refundedFrom(row);
    if (of) parts.set(of, [...(parts.get(of) ?? []), row]);
  }
  return payments
    .filter((row) => !refundedFrom(row))
    .map((payment) => {
      const { amountCents, cardFeeCents = 0, status, depositReturnId } = payment;
      // What was held of a deposit didn't go back by itself: its statement says what became of it.
      const gone = status === 'REFUNDED' && !depositReturnId;
      const refunds = [...(gone ? [payment] : []), ...(parts.get(payment.id ?? '') ?? [])].map(
        (row): WentBack => ({
          id: row.id,
          amountCents: row.amountCents,
          cardFeeCents: row.cardFeeCents ?? 0,
          at: row.refundedAt ?? null,
          paidWith: row.refundedWith ?? null,
          checkNumber: row.refundNumber ?? null,
          note: row.refundNote ?? null,
          byHand: isRefundByHand(payment, row),
        }),
      );
      const sum = (of: 'amountCents' | 'cardFeeCents') =>
        refunds.reduce((all, refund) => all + refund[of], 0);
      return {
        payment,
        amountCents: (gone ? 0 : amountCents) + sum('amountCents'),
        cardFeeCents: (gone ? 0 : cardFeeCents) + sum('cardFeeCents'),
        refunds: refunds.sort((a, b) => (b.at?.getTime() ?? 0) - (a.at?.getTime() ?? 0)),
      };
    });
}
