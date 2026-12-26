import type { PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { recordLeaseEvents } from '@/lib/leases/events';
import { askFor, unanswered } from '@/lib/payments/online';
import { providerBehind } from '@/lib/payments/provider';
import type { PaymentAnswer, PaymentsProvider } from '@/lib/providers/types';
import { isUnanswered, type PaymentStatusName } from './core';
import { PaymentInputError, paymentSummary } from './received';
import { toLedgerPayment } from './store';
import { settlePayment } from './webhooks';

/**
 * A payment counts as on its way until the provider says how it ended. The answer to the request can get
 * lost, and so can the word that a bank's money has arrived. Nobody would be asked for the rent again:
 * so the app asks the provider, and a manager decides about what the provider doesn't know.
 */

/** By then, whoever asked for the money has its answer, or never gets it. */
const ANSWERED_WITHIN_MS = 2 * 60_000;
/** No bank is faster than this. */
const ASK_AFTER_MS = 2 * 86_400_000;
/** Without an answer to so many in a row, the provider can't be reached. */
const TRIES = 3;

type Options = { client?: PrismaClient; now?: Date; provider?: PaymentsProvider };

/** What the provider says about a payment that was on its way. False while it still is. */
async function settleByAnswer(
  client: PrismaClient,
  { organizationId, providerReference }: { organizationId: string; providerReference: string },
  answer: PaymentAnswer,
  now: Date,
): Promise<boolean> {
  if (answer.status === 'pending') return false;
  const failure = answer.status === 'failed' ? answer.failure : null;
  const status: PaymentStatusName = failure ? 'FAILED' : 'SUCCEEDED';
  const payment = { organizationId, providerReference };
  return (await settlePayment(client, payment, status, now, failure)) > 0;
}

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
      createdAt: true,
      paymentMethod: { select: { provider: true, accountId: true } },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  let settled = 0;
  for (const [organizationId, payments] of Map.groupBy(waiting, (one) => one.organizationId)) {
    let silent = 0;
    for (const { id: paymentId, providerReference, createdAt, paymentMethod } of payments)
      try {
        const provider = await providerBehind(organizationId, paymentMethod, given);
        if (!provider) continue;
        if (providerReference) {
          const asked = { id: providerReference, takenAt: createdAt, now };
          const answer = await provider.paymentStatus(asked);
          const payment = { organizationId, providerReference };
          if (answer && (await settleByAnswer(client, payment, answer, now))) settled++;
        } else {
          await askFor(client, paymentId, { provider: given, now });
          settled++;
        }
        silent = 0;
      } catch (error) {
        // The next round asks again, and the other landlords still get theirs.
        console.error('A payment could not be checked', error);
        if (++silent === TRIES) break;
      }
  }
  return settled;
}

const STATUS = { pending: 'PENDING', succeeded: 'SUCCEEDED', failed: 'FAILED' } as const;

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
  const provider = await providerBehind(organizationId, row.paymentMethod, given);
  const said = async (): Promise<PaymentStatusName | null> => {
    if (!provider || (!reference && !requestKey)) return null;
    if (!reference) return (await askFor(client, row.id, { provider: given, now })).status;
    const answer = await provider.paymentStatus({ id: reference, takenAt: row.createdAt, now });
    if (!answer) return null;
    await settleByAnswer(client, { organizationId, providerReference: reference }, answer, now);
    return STATUS[answer.status];
  };
  const status = await said().catch((error) => {
    console.error('A payment could not be checked', error);
    throw new PaymentInputError('The bank can’t be reached. Try again later.');
  });
  if (status === 'PENDING')
    throw new PaymentInputError('The bank is still working on this payment.');
  if (status) return { received: status === 'SUCCEEDED', byBank: true };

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
        actorName: name,
        message: `Payment marked as ${outcome}: ${paymentSummary(payment)}`,
      },
    ]);
  });
  return { received, byBank: false };
}
