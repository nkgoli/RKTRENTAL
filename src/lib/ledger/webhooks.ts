import type { PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { isFailure, type Failure } from '@/lib/payments/failures';
import { noteFailure, unanswered } from '@/lib/payments/online';
import { correctLateFees } from './automatic-fees';
import type { PaymentStatusName } from './core';

/** What the test provider reports. Stripe has a way of its own: `payments/reports.ts`. */

export type LedgerWebhookEvent = {
  provider: 'mock';
  organizationId: string;
  eventType: string;
};

export type WebhookOutcome =
  | { kind: 'payment'; status: PaymentStatusName; updated: number }
  | { kind: 'payout'; status: string; updated: number }
  | { kind: 'ignored' };

const paymentEvents: Record<string, PaymentStatusName> = {
  'payment.succeeded': 'SUCCEEDED',
  'payment.failed': 'FAILED',
  'payment.refunded': 'REFUNDED',
};

const payoutEvents: Record<string, string> = {
  'payout.paid': 'paid',
  'payout.failed': 'failed',
};

/**
 * Which statuses a payment may move from; settled states never move backwards. One that failed can
 * still arrive: a manager may have given it up before the bank answered.
 */
const allowedFrom: Record<PaymentStatusName, PaymentStatusName[]> = {
  SUCCEEDED: ['PENDING', 'FAILED'],
  FAILED: ['PENDING'],
  REFUNDED: ['PENDING', 'SUCCEEDED'],
  PENDING: [],
};

/** Puts the provider's word about a payment on the ledger; says how many payments that changed. */
async function settlePayment(
  client: PrismaClient,
  {
    paymentId,
    ...payment
  }: {
    organizationId: string;
    providerReference: string;
    /** Its id in the app, where the provider names it. */
    paymentId: string | null;
  },
  status: PaymentStatusName,
  now: Date,
  failure: Failure | null,
): Promise<number> {
  const { organizationId, providerReference } = payment;
  // This can be faster than the answer to the request, which then has nothing left to say.
  if (paymentId && !(await client.payment.count({ where: payment })))
    await client.payment.updateMany({
      where: { id: paymentId, organizationId, ...unanswered },
      data: { providerReference },
    });
  const { count } = await client.payment.updateMany({
    where: {
      ...payment,
      OR: [
        { status: { in: allowedFrom[status] } },
        // What a manager said about it was only a guess.
        ...(status === 'FAILED' ? [{ status: 'SUCCEEDED' as const, answeredByHand: true }] : []),
      ],
    },
    data: {
      status,
      answeredByHand: false,
      ...(status === 'SUCCEEDED' ? { paidAt: now, failure: null } : {}),
      ...(status === 'FAILED' ? { failure } : {}),
      ...(status === 'REFUNDED' ? { refundedAt: now } : {}),
    },
  });
  if (!count) return count;
  const { leaseId, paymentMethodId } = await client.payment.findFirstOrThrow({
    where: payment,
    select: { leaseId: true, paymentMethodId: true },
  });
  // It may have failed before, and the rent looked late.
  if (status === 'SUCCEEDED') await correctLateFees(organizationId, leaseId, client);
  if (failure) await noteFailure(client, paymentMethodId, failure);
  return count;
}

/** The payment or payout that a report is about, and what else it says. Null when that is unclear. */
export function readReport(
  body: string,
): { reference: string; paymentId: string | null; failure: Failure | null } | null {
  let event: unknown;
  try {
    event = JSON.parse(body);
  } catch {
    return null;
  }
  const { providerReference, paymentId, failure } =
    (event as { data?: Record<string, unknown> } | null)?.data ?? {};
  if (typeof providerReference !== 'string' || !providerReference) return null;
  return {
    reference: providerReference,
    paymentId: typeof paymentId === 'string' ? paymentId : null,
    failure: isFailure(failure) ? failure : null,
  };
}

/**
 * Applies a verified, newly recorded webhook to the ledger. Call it after the webhook intake has
 * stored the event as 'created'; duplicates are filtered there, and this is safe to repeat anyway
 * because status transitions are guarded and only ever move forward.
 */
export async function applyPaymentWebhook(
  { organizationId, eventType }: LedgerWebhookEvent,
  body: string,
  client: PrismaClient = db,
): Promise<WebhookOutcome> {
  const report = readReport(body);
  if (!report) return { kind: 'ignored' };
  const { reference, paymentId, failure } = report;

  const paymentStatus = paymentEvents[eventType];
  if (paymentStatus) {
    const payment = { organizationId, providerReference: reference, paymentId };
    const updated = await settlePayment(client, payment, paymentStatus, new Date(), failure);
    return { kind: 'payment', status: paymentStatus, updated };
  }

  const payoutStatus = payoutEvents[eventType];
  if (payoutStatus) {
    const payout = await client.payout.findFirst({
      where: { organizationId, providerReference: reference },
    });
    if (!payout) return { kind: 'payout', status: payoutStatus, updated: 0 };
    if (payout.status === 'paid' || payout.status === 'failed')
      return { kind: 'payout', status: payout.status, updated: 0 };
    await client.payout.update({
      where: { id: payout.id },
      data: { status: payoutStatus },
    });
    return { kind: 'payout', status: payoutStatus, updated: 1 };
  }
  return { kind: 'ignored' };
}
