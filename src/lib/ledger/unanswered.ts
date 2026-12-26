import type { PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { recordLeaseEvents } from '@/lib/leases/events';
import { askEach } from '@/lib/payments/ask-each';
import { askFor, unanswered } from '@/lib/payments/online';
import { providerBehind } from '@/lib/payments/provider';
import type { PaymentsProvider } from '@/lib/providers/types';
import { isUnanswered, type PaymentStatusName } from './core';
import { askAboutPayment } from './news';
import { PaymentInputError, paymentSummary } from './received';
import { toLedgerPayment } from './store';

/**
 * A payment counts as on its way until the provider says how it ended. The answer to the request can get
 * lost, and so can the word that a bank's money has arrived. Nobody would be asked for the rent again:
 * so the app asks the provider, and a manager decides about what the provider doesn't know.
 */

/** By then, whoever asked for the money has its answer, or never gets it. */
const ANSWERED_WITHIN_MS = 2 * 60_000;
/** No bank is faster than this. */
const ASK_AFTER_MS = 2 * 86_400_000;

type Options = { client?: PrismaClient; now?: Date; provider?: PaymentsProvider };

/** Asks about every payment that can have an answer by now, and says how many got one. */
export async function askAboutPayments({
  client = db,
  now = new Date(),
  provider: given,
  organizationId: only,
}: Options & {
  /** Only this landlord's. */
  organizationId?: string;
} = {}): Promise<number> {
  const before = (ms: number) => ({ lte: new Date(now.getTime() - ms) });
  const waiting = await client.payment.findMany({
    where: {
      ...(only && { organizationId: only }),
      status: 'PENDING',
      OR: [
        { ...unanswered, askedAt: before(ANSWERED_WITHIN_MS) },
        { providerReference: { not: null }, createdAt: before(ASK_AFTER_MS) },
      ],
    },
    select: {
      id: true,
      organizationId: true,
      providerReference: true,
      paymentMethod: { select: { provider: true, accountId: true } },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  let settled = 0;
  await askEach(
    waiting,
    ({ organizationId, paymentMethod }) => `${organizationId} ${paymentMethod?.accountId}`,
    async ({ id, organizationId, providerReference, paymentMethod }) => {
      const asked = { client, provider: given };
      const provider = await providerBehind(organizationId, paymentMethod, asked);
      if (!provider) return;
      if (!providerReference) await askFor(client, id, { provider: given, now });
      else {
        const payment = { organizationId, providerReference };
        const { changed } = await askAboutPayment(client, payment, provider, now);
        if (!changed) return;
      }
      settled++;
    },
  );
  return settled;
}

/** What a manager says about one that never got an answer. The provider is asked once more first. */
export async function settleUnanswered(
  { organizationId, name }: { organizationId: string; name: string },
  paymentId: string,
  received: boolean,
  { client = db, now = new Date(), provider: given }: Options = {},
): Promise<{ received: boolean; byBank: boolean }> {
  const row = await client.payment.findFirst({
    where: { id: paymentId, organizationId },
    include: { paymentMethod: true },
  });
  const payment = row && toLedgerPayment(row);
  if (!row || !payment || !isUnanswered(payment, now))
    throw new PaymentInputError('This payment has been settled already.');

  const { providerReference: reference, requestKey } = row;
  const provider = await providerBehind(organizationId, row.paymentMethod, {
    client,
    provider: given,
  });
  const said = async (): Promise<PaymentStatusName | null> => {
    if (!provider || (!reference && !requestKey)) return null;
    if (!reference) return (await askFor(client, row.id, { provider: given, now })).status;
    const its = { organizationId, providerReference: reference };
    const { known } = await askAboutPayment(client, its, provider, now);
    if (!known) return null;
    const { status } = await client.payment.findUniqueOrThrow({
      where: { id: paymentId },
      select: { status: true },
    });
    return status;
  };
  const status = await said().catch((error) => {
    console.error('A payment could not be checked', error);
    throw new PaymentInputError('The bank can’t be reached. Try again later.');
  });
  if (status === 'PENDING')
    throw new PaymentInputError('The bank is still working on this payment.');
  if (status) return { received: status !== 'FAILED', byBank: true };

  await client.$transaction(async (tx) => {
    const { count } = await tx.payment.updateMany({
      where: { id: paymentId, organizationId, status: 'PENDING' },
      data: received ? { status: 'SUCCEEDED', paidAt: now } : { status: 'FAILED' },
    });
    if (!count) throw new PaymentInputError('This payment has been settled already.');
    const outcome = received ? 'received' : 'not received';
    await recordLeaseEvents(tx, organizationId, row.leaseId, [
      {
        kind: 'NOTE',
        area: 'MONEY',
        actorName: name,
        message: `Payment marked as ${outcome}: ${paymentSummary(payment)}`,
      },
    ]);
  });
  return { received, byBank: false };
}
