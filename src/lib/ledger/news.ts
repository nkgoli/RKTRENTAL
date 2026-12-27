import type { Prisma, PrismaClient } from '@prisma/client';
import type { Failure } from '@/lib/payments/failures';
import { noteFailure, unanswered } from '@/lib/payments/online';
import type { PaymentNews, PaymentsProvider } from '@/lib/providers/types';
import { correctLateFees } from './automatic-fees';
import type { PaymentStatusName } from './core';
import { fitRefunds } from './refunds';
import { lock, ONE_AT_A_TIME } from './store';

/**
 * What the provider says about a payment, put on the ledger. It can say the same thing twice, late, or
 * out of turn: so what counts is how the payment stands there now, and not what has just happened to it.
 */

type OnePayment = {
  organizationId: string;
  providerReference: string;
  /** Its id in the app, where the provider names it. Nothing else is known while its answer is on the way. */
  paymentId?: string | null;
};

type Row = Prisma.PaymentGetPayload<object>;

/** Makes the ledger say the same as the provider, and says whether that is news. */
async function fit(
  tx: Prisma.TransactionClient,
  { id, status, paidAt, failure: known, paymentMethodId, answeredByHand }: Row,
  providerReference: string,
  news: PaymentNews,
  now: Date,
): Promise<boolean> {
  if (news.status === 'pending') {
    await tx.payment.updateMany({ where: { id, ...unanswered }, data: { providerReference } });
    return false;
  }
  const failure: Failure | null =
    news.status === 'failed' ? news.failure : news.back?.taken ? 'returned' : null;
  const from: PaymentStatusName[] = failure
    ? [
        'PENDING',
        // A manager can have given it up, without knowing why.
        ...(known ? [] : (['FAILED'] as const)),
        // Money that has arrived can only be lost by going back. That a manager said so isn't enough.
        ...(failure === 'returned' || answeredByHand ? (['SUCCEEDED'] as const) : []),
      ]
    : ['PENDING', 'FAILED'];
  let changed = false;
  if (from.includes(status)) {
    const { count } = await tx.payment.updateMany({
      where: { id, status },
      data: {
        providerReference,
        failure,
        answeredByHand: false,
        status: failure ? 'FAILED' : 'SUCCEEDED',
        // Money that the bank took back and gave again came in on the first day.
        ...(!failure && { paidAt: paidAt ?? now }),
      },
    });
    changed = count > 0;
    if (changed && failure) await noteFailure(tx, paymentMethodId, failure);
  }
  // The bank says the same, and nobody has to ask about it again.
  if (answeredByHand && !changed)
    await tx.payment.update({ where: { id }, data: { providerReference, answeredByHand: false } });
  if (failure || !news.back) return changed;
  return (await fitRefunds(tx, id, news.back, now)) || changed;
}

/** Asks the provider how a payment stands, and puts that on the ledger. */
export async function askAboutPayment(
  client: PrismaClient,
  { organizationId, providerReference, paymentId }: OnePayment,
  provider: PaymentsProvider,
  now: Date,
): Promise<{
  /** Both know the payment. */
  known: boolean;
  /** The ledger said something else until now. */
  changed: boolean;
}> {
  const { accountId } = provider;
  const { leaseId, ...said } = await client.$transaction(async (tx) => {
    const found = await tx.payment.findFirst({
      where: {
        organizationId,
        ...(accountId && { paymentMethod: { accountId } }),
        OR: [{ providerReference }, ...(paymentId ? [{ id: paymentId, ...unanswered }] : [])],
      },
      select: { id: true },
    });
    if (!found) return { leaseId: null, known: false, changed: false };
    // Asked before somebody else has written down what they heard, the answer could be older than that.
    await lock(tx, `payment:${found.id}`);
    const payment = await tx.payment.findUniqueOrThrow({ where: { id: found.id } });
    const asked = { id: providerReference, takenAt: payment.createdAt, now };
    const news = await provider.paymentStatus(asked);
    return {
      leaseId: payment.leaseId,
      known: news !== null,
      changed: news !== null && (await fit(tx, payment, providerReference, news, now)),
    };
  }, ONE_AT_A_TIME);
  // It can have failed before, and the rent looked late.
  if (leaseId && said.changed) await correctLateFees(organizationId, leaseId, client);
  return said;
}
