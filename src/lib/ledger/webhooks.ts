import type { Prisma, PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { isFailure, type Failure } from '@/lib/payments/failures';
import { noteFailure, unanswered } from '@/lib/payments/online';
import { correctLateFees } from './automatic-fees';
import { centsToDecimal, refundRef, toCents, type Cents, type PaymentStatusName } from './core';
import { lock } from './store';

export type LedgerWebhookEvent = {
  provider: 'mock' | 'stripe';
  organizationId: string;
  eventType: string;
};

export type WebhookOutcome =
  | { kind: 'payment'; status: PaymentStatusName; updated: number }
  | { kind: 'payout'; status: string; updated: number }
  | { kind: 'ignored' };

/** Event type -> the payment status it implies (mock `payment.*`, Stripe `payment_intent.*`/`charge.*`). */
const paymentEvents: Record<string, PaymentStatusName> = {
  'payment.succeeded': 'SUCCEEDED',
  'payment.failed': 'FAILED',
  'payment.refunded': 'REFUNDED',
  'payment_intent.succeeded': 'SUCCEEDED',
  'payment_intent.payment_failed': 'FAILED',
  'charge.refunded': 'REFUNDED',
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

type OnePayment = { organizationId: string; providerReference: string };

async function setStatus(
  client: PrismaClient | Prisma.TransactionClient,
  { organizationId, providerReference }: OnePayment,
  status: PaymentStatusName,
  now: Date,
  failure: Failure | null = null,
): Promise<number> {
  const { count } = await client.payment.updateMany({
    where: { organizationId, providerReference, status: { in: allowedFrom[status] } },
    data: {
      status,
      ...(status === 'SUCCEEDED' ? { paidAt: now, failure: null } : {}),
      ...(status === 'FAILED' ? { failure } : {}),
      ...(status === 'REFUNDED' ? { refundedAt: now } : {}),
    },
  });
  return count;
}

/** Puts the provider's word about a payment on the ledger; says how many payments that changed. */
export async function settlePayment(
  client: PrismaClient,
  {
    paymentId,
    ...payment
  }: OnePayment & {
    /** Its id in the app, where the provider names it. */
    paymentId?: string | null;
  },
  status: PaymentStatusName,
  now = new Date(),
  failure: Failure | null = null,
): Promise<number> {
  const { organizationId, providerReference } = payment;
  // This can be faster than the answer to the request, which then has nothing left to say.
  if (paymentId && !(await client.payment.count({ where: payment })))
    await client.payment.updateMany({
      where: { id: paymentId, organizationId, ...unanswered },
      data: { providerReference },
    });
  const count = await setStatus(client, payment, status, now, failure);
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

/** What has gone back of a payment so far, when that wasn't all of it. */
export function refundedSoFar(event: LedgerWebhookEvent, body: string): Cents | null {
  if (event.provider !== 'stripe') return null;
  const { object } = (JSON.parse(body) as { data?: { object?: StripeCharge } }).data ?? {};
  const cents = object?.amount_refunded;
  return object?.refunded || !Number.isSafeInteger(cents) || !cents ? null : cents;
}
type StripeCharge = { refunded?: boolean; amount_refunded?: number };

/**
 * Takes what has gone back in all off a payment, the way `refundPayment` does. A refund the app made
 * itself is on the ledger already and changes nothing, nor does hearing of the same one twice.
 */
async function postRefund(
  client: PrismaClient,
  where: { organizationId: string; providerReference: string },
  totalCents: Cents,
  now: Date,
): Promise<number> {
  return client.$transaction(async (tx) => {
    const found = await tx.payment.findFirst({ where, select: { id: true } });
    if (!found) return 0;
    const { id } = found;
    await lock(tx, `payment:${id}`);
    const payment = await tx.payment.findUniqueOrThrow({ where: { id } });
    // Fees come on top of what is on the ledger, so all of a payment can be back before all is.
    const earlier = await tx.payment.findMany({
      where: { providerReference: { startsWith: refundRef(id, '') } },
    });
    const leftCents = toCents(payment.amount);
    const more = totalCents - earlier.reduce((sum, { amount }) => sum + toCents(amount), 0);
    if (more <= 0 || payment.status === 'REFUNDED') return 0;
    if (more >= leftCents) return setStatus(tx, where, 'REFUNDED', now);
    await tx.payment.update({
      where: { id },
      // Nothing goes back that hasn't arrived, even if that news is still under way.
      data: {
        amount: centsToDecimal(leftCents - more),
        status: 'SUCCEEDED',
        paidAt: payment.paidAt ?? now,
      },
    });
    await tx.payment.create({
      data: {
        organizationId: payment.organizationId,
        leaseId: payment.leaseId,
        amount: centsToDecimal(more),
        status: 'REFUNDED',
        providerReference: refundRef(id, `provider-${totalCents}`),
        paidAt: now,
        refundedAt: now,
      },
    });
    return 1;
  });
}

/** The provider object id the event refers to (the stored Payment/Payout providerReference). */
export function referenceFromPayload(
  provider: 'mock' | 'stripe',
  eventType: string,
  body: string,
): string | null {
  let event: unknown;
  try {
    event = JSON.parse(body);
  } catch {
    return null;
  }
  const data = (event as { data?: Record<string, unknown> } | null)?.data;
  if (!data) return null;
  const object =
    provider === 'stripe' ? (data.object as Record<string, unknown> | undefined) : data;
  // Stripe charge.* events carry the charge id; the stored reference is the payment intent.
  const candidate =
    provider === 'stripe'
      ? eventType.startsWith('charge.')
        ? (object?.payment_intent ?? object?.id)
        : object?.id
      : object?.providerReference;
  return typeof candidate === 'string' && candidate ? candidate : null;
}

/** What else a report says about a payment: its id in the app, and why no money came. */
function aboutPayment(event: LedgerWebhookEvent, body: string) {
  const { data } = JSON.parse(body) as { data?: Record<string, unknown> };
  const { paymentId, failure } = (event.provider === 'mock' && data) || {};
  return {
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
  event: LedgerWebhookEvent,
  body: string,
  client: PrismaClient = db,
): Promise<WebhookOutcome> {
  const reference = referenceFromPayload(event.provider, event.eventType, body);
  if (!reference) return { kind: 'ignored' };
  const { organizationId } = event;

  const paymentStatus = paymentEvents[event.eventType];
  if (paymentStatus) {
    const payment = { organizationId, providerReference: reference };
    const part = paymentStatus === 'REFUNDED' ? refundedSoFar(event, body) : null;
    const now = new Date();
    const { paymentId, failure } = aboutPayment(event, body);
    const updated = part
      ? await postRefund(client, payment, part, now)
      : await settlePayment(client, { ...payment, paymentId }, paymentStatus, now, failure);
    return { kind: 'payment', status: paymentStatus, updated };
  }

  const payoutStatus = payoutEvents[event.eventType];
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
