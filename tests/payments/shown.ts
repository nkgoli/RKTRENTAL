import { toPaymentViews, type PaymentView } from '@/components/payments/ledger-view';
import { paymentHistory, refundRef, type LedgerCharge, type LedgerPayment } from '@/lib/ledger';

/** Payments for tests of what is shown, put together by the code that does it for the pages. */

export const on = (value: string) => new Date(`${value}T00:00:00.000Z`);

/** A check for the rent of December that a manager entered. */
export const check = (change: Partial<LedgerPayment> = {}): LedgerPayment => ({
  ...{ id: 'p1', leaseId: 'dana', amountCents: 185_000, status: 'SUCCEEDED' },
  ...{ paidAt: on('2026-12-03'), createdAt: on('2026-12-03') },
  ...{ providerReference: 'manual:dana:key', paidWith: 'CHECK', checkNumber: '1042' },
  ...{ note: 'Dropped off', ...change },
});

/** The same rent, paid online with a card. */
export const online = (change: Partial<LedgerPayment> = {}): LedgerPayment =>
  check({
    ...{ id: 'p2', providerReference: 'pi_2', paidWith: null, checkNumber: null, note: null },
    ...{ cardFeeCents: 5_365, ...change },
  });

/** What went back of a payment on December 10. */
export const wentBack = (
  of: LedgerPayment,
  amountCents: number,
  change: Partial<LedgerPayment> = {},
): LedgerPayment => ({
  ...{ id: `${of.id}-back`, leaseId: of.leaseId, amountCents, status: 'REFUNDED' },
  ...{ createdAt: of.createdAt, paidAt: on('2026-12-10'), refundedAt: on('2026-12-10') },
  ...{ providerReference: refundRef(of.id!, 'back'), refundedWith: 'CASH', ...change },
});

type Settled = { applied?: Record<string, number>; fees?: Record<string, number> };

/** As a ledger has them, the newest first. What isn't applied to charges is credit. */
export function entries(payments: LedgerPayment[], { applied = {}, fees = {} }: Settled = {}) {
  const rows = Object.entries(applied).map(([paymentId, amountCents]) => ({
    applied: [{ paymentId, amountCents, date: null, method: '' }],
  }));
  const charges = Object.entries(fees).map(
    ([returnedPaymentId, amountCents]): Pick<
      LedgerCharge,
      'returnedPaymentId' | 'amountCents'
    > => ({
      returnedPaymentId,
      amountCents,
    }),
  );
  return paymentHistory(payments, rows, new Date('2026-12-22T15:00:00.000Z'), charges);
}

/** The same as the pages show them. */
export const shown = (...given: Parameters<typeof entries>): PaymentView[] =>
  toPaymentViews(entries(...given));
