import type { Prisma, PrismaClient } from '@prisma/client';
import { centsToDecimal, toCents, type Cents } from '@/lib/ledger/core';
import { lock } from '@/lib/ledger/store';
import type { PaymentAnswer, PaymentsProvider } from '@/lib/providers/types';
import { endsMethod, type Failure } from './failures';
import { providerBehind } from './provider';

/**
 * Money that a provider is asked for. The payment is on the ledger first, as on its way: an answer that
 * gets lost, or a server that stops, must not let anybody pay twice, or lose what was paid.
 */

type Reader = PrismaClient | Prisma.TransactionClient;

/** How long somebody waits for the answer to a payment that is being asked for already. */
export const ONE_AT_A_TIME = { maxWait: 10_000, timeout: 60_000 };

/** A payment to put on the ledger, with all that it takes to ask for it, now or once more. */
export const toAskFor = ({
  amountCents,
  feeCents,
  key,
  now,
  sentAt = now,
  ...rest
}: {
  organizationId: string;
  leaseId: string;
  paymentMethodId: string;
  autopayRunId?: string;
  amountCents: Cents;
  /** What the card costs on top. */
  feeCents: Cents;
  key: string;
  now: Date;
  /** The day it counts for, when that is an earlier one. */
  sentAt?: Date;
}): Prisma.PaymentUncheckedCreateInput => ({
  ...rest,
  amount: centsToDecimal(amountCents),
  cardFee: centsToDecimal(feeCents),
  status: 'PENDING',
  requestKey: key,
  askedAt: now,
  createdAt: sentAt,
});

/** What nobody has an answer to yet. */
export const unanswered = {
  status: 'PENDING',
  providerReference: null,
  requestKey: { not: null },
} satisfies Prisma.PaymentWhereInput;

const read = (client: Reader, id: string) =>
  client.payment.findUniqueOrThrow({ where: { id }, include: { paymentMethod: true } });
type Asked = Awaited<ReturnType<typeof read>>;

/** What the bank won't take money from again isn't offered to the tenant any more. */
export async function noteFailure(
  client: Reader,
  paymentMethodId: string | null,
  failure: Failure,
): Promise<void> {
  if (paymentMethodId && endsMethod(failure))
    await client.paymentMethod.update({
      where: { id: paymentMethodId },
      data: { problem: failure },
    });
}

const STATUS = { succeeded: 'SUCCEEDED', pending: 'PENDING', failed: 'FAILED' } as const;

/** Puts an answer on the ledger, unless the provider's own report of it was faster. */
async function post(
  client: Reader,
  { id, paymentMethodId }: Asked,
  answer: PaymentAnswer,
  now: Date,
) {
  const failure = answer.status === 'failed' ? answer.failure : null;
  const { count } = await client.payment.updateMany({
    where: { id, ...unanswered },
    data: {
      status: STATUS[answer.status],
      providerReference: answer.id,
      paidAt: answer.status === 'succeeded' ? now : null,
      failure,
    },
  });
  if (count && failure) await noteFailure(client, paymentMethodId, failure);
}

/**
 * Asks for the money of a payment that has no answer yet, and says how it stands after that. Asking twice
 * takes it once: the provider knows the request again, and once it doesn't, it is asked what became of it.
 * Throws when there is no answer this time either; the payment stays on its way then.
 */
export async function askFor(
  client: PrismaClient,
  paymentId: string,
  { provider: given, now }: { provider?: PaymentsProvider; now: Date },
): Promise<Asked> {
  const before = await read(client, paymentId);
  const waits = ({ status, providerReference, requestKey }: Asked) =>
    status === 'PENDING' && !providerReference && requestKey !== null;
  if (!waits(before)) return before;
  const provider = await providerBehind(before.organizationId, before.paymentMethod, given);
  if (!provider) throw new Error('Payments provider unavailable');
  let answer = null as PaymentAnswer | null;
  try {
    return await client.$transaction(async (tx) => {
      // Whoever presses twice waits here for the answer to the first time.
      await lock(tx, `ask:${paymentId}`);
      const payment = await read(tx, paymentId);
      const { organizationId, paymentMethod: method, requestKey: key, askedAt } = payment;
      if (!waits(payment) || !method || !key || !askedAt) return payment;
      const { providerToken: token, customer } = method;
      answer =
        now.getTime() - askedAt.getTime() < provider.remembersMs
          ? await provider.charge({
              paymentId,
              organizationId,
              method: { token, customer, type: method.type === 'card' ? 'card' : 'ach' },
              money: {
                amountCents: toCents(payment.amount) + toCents(payment.cardFee),
                currency: 'usd',
              },
              key,
            })
          : ((await provider.findPayment({ paymentId, customer, askedAt })) ?? {
              id: null,
              status: 'failed',
              failure: 'unsent',
            });
      await post(tx, payment, answer, now);
      return read(tx, paymentId);
    }, ONE_AT_A_TIME);
  } catch (error) {
    if (!answer) throw error;
    // The answer took longer than the lock. It belongs on the ledger all the same.
    await post(client, before, answer, now);
    return read(client, paymentId);
  }
}
