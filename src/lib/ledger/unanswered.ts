import type { PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { recordLeaseEvents } from '@/lib/leases/events';
import { paymentsProvider } from '@/lib/providers';
import type { PaymentOutcome, PaymentsProvider } from '@/lib/providers/types';
import { isUnanswered, type PaymentStatusName } from './core';
import { PaymentInputError, paymentSummary } from './received';
import { toLedgerPayment } from './store';
import { settlePayment } from './webhooks';

/**
 * A bank payment counts as on its way until the provider says how it ended. That message can get
 * lost, and nobody would be asked for the rent again: so the app asks the provider, and a manager
 * decides about what the provider doesn't know.
 */

/** No bank is faster than this. */
const ASK_AFTER_MS = 2 * 86_400_000;

type Options = { client?: PrismaClient; now?: Date; provider?: PaymentsProvider };

const SETTLED: Record<Exclude<PaymentOutcome, 'pending'>, PaymentStatusName> = {
  succeeded: 'SUCCEEDED',
  failed: 'FAILED',
};

/** Null while payments are not connected. */
export const providerOf = (organizationId: string, given?: PaymentsProvider) =>
  given ? Promise.resolve(given) : paymentsProvider(organizationId).catch(() => null);

/** Asks about every payment that can have an answer by now. */
export async function askAboutPayments({
  client = db,
  now = new Date(),
  provider: given,
}: Options = {}): Promise<number> {
  const waiting = await client.payment.findMany({
    where: {
      status: 'PENDING',
      providerReference: { not: null },
      createdAt: { lte: new Date(now.getTime() - ASK_AFTER_MS) },
    },
    select: { organizationId: true, providerReference: true, createdAt: true },
    orderBy: { createdAt: 'asc' },
  });
  let settled = 0;
  for (const organizationId of new Set(waiting.map((payment) => payment.organizationId))) {
    const provider = await providerOf(organizationId, given);
    if (!provider) continue;
    try {
      for (const payment of waiting.filter((one) => one.organizationId === organizationId)) {
        const id = payment.providerReference!;
        const outcome = await provider.paymentStatus({ id, takenAt: payment.createdAt, now });
        if (outcome && outcome !== 'pending')
          settled += await settlePayment(
            client,
            { organizationId, providerReference: id },
            SETTLED[outcome],
            now,
          );
      }
    } catch (error) {
      // It can't be reached. The next round asks again, and the other organizations still get theirs.
      console.error('Bank payments could not be checked', error);
    }
  }
  return settled;
}

/** What a manager says about one that never got an answer. The provider is asked once more first. */
export async function settleUnanswered(
  { organizationId, name }: { organizationId: string; name: string },
  paymentId: string,
  received: boolean,
  { client = db, now = new Date(), provider: given }: Options = {},
): Promise<{ received: boolean; byBank: boolean }> {
  const row = await client.payment.findFirst({ where: { id: paymentId, organizationId } });
  const payment = row && toLedgerPayment(row);
  if (!row || !payment || !isUnanswered(payment, now))
    throw new PaymentInputError('This payment has been settled already.');

  const id = row.providerReference;
  const provider = id ? await providerOf(organizationId, given) : null;
  const outcome =
    id && provider
      ? await provider.paymentStatus({ id, takenAt: row.createdAt, now }).catch(() => {
          throw new PaymentInputError('The bank can’t be reached. Try again later.');
        })
      : null;
  if (outcome === 'pending')
    throw new PaymentInputError('The bank is still working on this payment.');
  if (id && outcome) {
    await settlePayment(client, { organizationId, providerReference: id }, SETTLED[outcome], now);
    return { received: outcome === 'succeeded', byBank: true };
  }

  await client.$transaction(async (tx) => {
    const { count } = await tx.payment.updateMany({
      where: { id: paymentId, organizationId, status: 'PENDING' },
      data: received ? { status: 'SUCCEEDED', paidAt: now } : { status: 'FAILED' },
    });
    if (!count) throw new PaymentInputError('This payment has been settled already.');
    const said = received ? 'received' : 'not received';
    await recordLeaseEvents(tx, organizationId, row.leaseId, [
      {
        kind: 'NOTE',
        actorName: name,
        message: `Payment marked as ${said}: ${paymentSummary(payment)}`,
      },
    ]);
  });
  return { received, byBank: false };
}
