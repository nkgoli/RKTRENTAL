import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { providerBehind } from '@/lib/payments/provider';
import type { PaymentNews, PaymentsProvider } from '@/lib/providers/types';
import { centsToDecimal, planRefund, refundRef, toCents, type Cents } from './core';
import { formatMoney } from './statement';
import { lock, ONE_AT_A_TIME } from './store';

type Tx = Prisma.TransactionClient;

/** What went back of a payment in parts. Each part is a payment of its own, the newest first. */
const partsOf = (tx: Tx, paymentId: string) =>
  tx.payment.findMany({
    where: { providerReference: { startsWith: refundRef(paymentId, '') } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  });
const sumOf = (amounts: { toString(): string }[]): Cents =>
  amounts.reduce((sum: number, amount) => sum + toCents(amount), 0);

/** What has gone back of a payment in all: the money, and how much of it was a card's fee. */
type Back = Pick<NonNullable<PaymentNews['back']>, 'refundedCents' | 'feeCents'>;

/**
 * Makes the ledger say that so much of a payment has gone back in all, and says whether that is news. It
 * can be less than before: money that can't be given back returns to the landlord. The payment has to be
 * locked.
 */
export async function fitRefunds(
  tx: Tx,
  paymentId: string,
  { refundedCents, feeCents }: Back,
  now: Date,
  /** Of the part that goes back now. */
  reference = refundRef(paymentId, randomUUID()),
): Promise<boolean> {
  const payment = await tx.payment.findUniqueOrThrow({ where: { id: paymentId } });
  if (payment.status !== 'SUCCEEDED' && payment.status !== 'REFUNDED') return false;
  // What was held of a deposit went with its statement.
  if (payment.depositReturnId) return false;
  const { organizationId, leaseId } = payment;
  const parts = await partsOf(tx, paymentId);
  const apart = sumOf(parts.map(({ amount }) => amount));
  const feeApart = sumOf(parts.map(({ cardFee }) => cardFee));
  const paid = toCents(payment.amount) + apart;
  const known = payment.status === 'REFUNDED' ? paid : apart;
  // Of what a landlord gives back at Stripe itself, nobody says how much is the fee: the rent comes first.
  const back = Math.min(refundedCents - feeCents, paid);
  if (back === known) return false;
  if (back === paid) {
    await tx.payment.update({
      where: { id: paymentId },
      data: { status: 'REFUNDED', refundedAt: now },
    });
    return true;
  }
  let feesBack = feeApart;
  if (back > apart) {
    const itsFee = Math.min(Math.max(0, feeCents - feeApart), toCents(payment.cardFee));
    feesBack += itsFee;
    await tx.payment.create({
      data: {
        organizationId,
        leaseId,
        amount: centsToDecimal(back - apart),
        cardFee: centsToDecimal(itsFee),
        status: 'REFUNDED',
        providerReference: reference,
        paidAt: now,
        refundedAt: now,
      },
    });
  }
  // Where money comes back, a refund has failed: the part of just that amount goes first.
  let returned = apart - back;
  const isIt = ({ amount }: (typeof parts)[number]) => Number(toCents(amount) === returned);
  for (const { id, amount, cardFee } of parts.toSorted((a, b) => isIt(b) - isIt(a))) {
    if (returned <= 0) break;
    const [cents, fee] = [toCents(amount), toCents(cardFee)];
    const left = Math.max(0, cents - returned);
    const feeLeft = left && Math.min(fee, Math.max(0, fee - feesBack + feeCents));
    if (left)
      await tx.payment.update({
        where: { id },
        data: { amount: centsToDecimal(left), cardFee: centsToDecimal(feeLeft) },
      });
    else await tx.payment.delete({ where: { id } });
    returned -= cents - left;
    feesBack -= fee - feeLeft;
  }
  await tx.payment.update({
    where: { id: paymentId },
    data: {
      amount: centsToDecimal(paid - back),
      cardFee: centsToDecimal(toCents(payment.cardFee) + feeApart - feesBack),
      status: 'SUCCEEDED',
      refundedAt: null,
    },
  });
  if (back < known)
    await tx.leaseEvent.create({
      data: {
        organizationId,
        leaseId,
        kind: 'NOTE',
        area: 'MONEY',
        message: `Refund didn’t go through: ${formatMoney(known - back)}`,
      },
    });
  return true;
}

/**
 * Gives a payment back, or a part of it. As much of a card's fee goes back with it: the card companies
 * want that.
 */
export async function refundPayment(
  input: {
    organizationId: string;
    paymentId: string;
    amountCents?: Cents;
    idempotencyKey: string;
  },
  options: { client?: PrismaClient; provider?: PaymentsProvider; now?: Date } = {},
): Promise<{ refundedCents: Cents; duplicate: boolean }> {
  const { client = db, now = new Date() } = options;
  const { organizationId, paymentId, idempotencyKey } = input;
  const reference = refundRef(paymentId, idempotencyKey);
  const DUPLICATE = { refundedCents: 0, duplicate: true };
  /** What has gone back in all, once the provider has said yes. */
  let agreed = null as { cents: Cents; back: Back } | null;
  const post = async (tx: Tx, { cents, back }: { cents: Cents; back: Back }) => {
    await fitRefunds(tx, paymentId, back, now, reference);
    return { refundedCents: cents, duplicate: false };
  };
  try {
    return await client.$transaction(async (tx) => {
      // The provider reports it at once. That has to wait until it is on the ledger from here.
      await lock(tx, `payment:${paymentId}`);
      const row = await tx.payment.findFirst({
        where: { id: paymentId, organizationId },
        include: { paymentMethod: true },
      });
      if (!row) throw new Error('Payment not found');
      if (row.depositReturnId) throw new Error('Payment belongs to a settled deposit');
      if (await tx.payment.findUnique({ where: { providerReference: reference } }))
        return DUPLICATE;
      const plan = planRefund(
        { id: row.id, amountCents: toCents(row.amount), status: row.status },
        input.amountCents,
        idempotencyKey,
      );
      if (plan.kind === 'noop') return DUPLICATE;
      const cents = plan.refundCents;
      const feeCents = Math.round((toCents(row.cardFee) * cents) / toCents(row.amount));

      const { providerReference: chargeId } = row;
      if (chargeId && !chargeId.startsWith('manual:')) {
        const provider = await providerBehind(organizationId, row.paymentMethod, {
          client: tx,
          provider: options.provider,
        });
        if (!provider) throw new Error('Payments provider unavailable');
        const { status } = await provider.refund({
          chargeId,
          amountCents: cents + feeCents,
          feeCents,
          key: reference,
        });
        if (status === 'failed') {
          // It can have gone back there already, without the app hearing of it.
          const news = await provider.paymentStatus({ id: chargeId, takenAt: row.createdAt, now });
          if (news?.back && (await fitRefunds(tx, paymentId, news.back, now))) return DUPLICATE;
          throw new Error('Payment was not refunded by the provider');
        }
      }
      const parts = await partsOf(tx, paymentId);
      const feesBack = sumOf(parts.map(({ cardFee }) => cardFee)) + feeCents;
      const back = {
        refundedCents: sumOf(parts.map(({ amount }) => amount)) + cents + feesBack,
        feeCents: feesBack,
      };
      agreed = { cents, back };
      return post(tx, agreed);
    }, ONE_AT_A_TIME);
  } catch (error) {
    if (!agreed) throw error;
    // The answer took longer than the lock. The money goes back all the same.
    const refund = agreed;
    return client.$transaction((tx) => post(tx, refund));
  }
}
