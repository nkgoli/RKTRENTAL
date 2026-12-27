import { randomUUID } from 'node:crypto';
import type { Payment, Prisma, PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { providerBehind } from '@/lib/payments/provider';
import type { PaymentNews, PaymentsProvider } from '@/lib/providers/types';
import {
  centsToDecimal,
  HELD,
  isHeld,
  isOnline,
  planRefund,
  refundRef,
  toCents,
  type Cents,
} from './core';
import { PaymentInputError } from './payment-input';
import { formatMoney } from './statement';
import { lock, lockLedger, ONE_AT_A_TIME } from './store';

/**
 * What went back of a payment. Each time is a REFUNDED payment of its own, and what is left of the first
 * one stays SUCCEEDED: all of them together are what came in. Of a payment that is gone altogether, the
 * payment itself says what went back last.
 */

type Tx = Prisma.TransactionClient;

/** How a manager gave it back outside the app. Without `refundedWith`, the provider did. */
type ByHand = Pick<Payment, 'refundedWith' | 'refundNumber' | 'refundNote'>;
const BY_PROVIDER: ByHand = { refundedWith: null, refundNumber: null, refundNote: null };

/** What went back at one time. */
export type Refund = ByHand & {
  /** Its row, or that of the payment. A new one has none yet. */
  id: string | null;
  cents: Cents;
  /** How much of the card's fee went with it. Nobody gives that back by hand. */
  feeCents: Cents;
  /** Older refunds don't say. */
  at: Date | null;
  reference: string;
};

/** A payment, what is left of it, and what went back, the newest first. */
export type Refunds = {
  payment: Payment;
  leftCents: Cents;
  leftFeeCents: Cents;
  refunds: Refund[];
};

export const sumOf = (refunds: Pick<Refund, 'cents'>[]): Cents =>
  refunds.reduce((sum, { cents }) => sum + cents, 0);
const feesOf = (refunds: Pick<Refund, 'feeCents'>[]): Cents =>
  refunds.reduce((sum, { feeCents }) => sum + feeCents, 0);
/** What the provider gave back. It knows nothing of the others. */
const itsOwn = (refunds: Refund[]) => refunds.filter(({ refundedWith }) => !refundedWith);

/** The rows of what went back of a payment, apart from its own. */
export const partsOf = (paymentId: string) => ({
  providerReference: { startsWith: refundRef(paymentId, '') },
});
/** What was held of a deposit is no money that came in, and doesn't become any by going back. */
export const partRef = (payment: Pick<Payment, 'id' | 'providerReference'>, key: string) =>
  refundRef(payment.id, isHeld(payment) ? `${key}${HELD}` : key);

async function readRefunds(tx: Tx, payment: Payment): Promise<Refunds> {
  const parts = await tx.payment.findMany({
    where: partsOf(payment.id),
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  });
  const refund = (row: Payment, feeCents: Cents): Refund => ({
    id: row.id,
    cents: toCents(row.amount),
    feeCents,
    at: row.refundedAt,
    reference: row.providerReference ?? '',
    refundedWith: row.refundedWith,
    refundNumber: row.refundNumber,
    refundNote: row.refundNote,
  });
  const gone = payment.status === 'REFUNDED';
  const fee = toCents(payment.cardFee);
  const feeGone = gone && !payment.refundedWith ? fee : 0;
  return {
    payment,
    leftCents: gone ? 0 : toCents(payment.amount),
    leftFeeCents: fee - feeGone,
    refunds: [
      ...(gone ? [refund(payment, feeGone)] : []),
      ...parts.map((part) => refund(part, toCents(part.cardFee))),
    ],
  };
}

/** Puts what is left of a payment on the ledger, and what went back of it. It must have arrived. */
export async function writeRefunds(
  tx: Tx,
  { payment, leftCents, leftFeeCents, refunds }: Refunds,
): Promise<void> {
  const { id: paymentId, organizationId, leaseId } = payment;
  const own = leftCents ? null : (refunds.find(({ id }) => id === paymentId) ?? refunds[0]);
  const parts = refunds.filter((refund) => refund !== own);
  const rowOf = ({ id }: Refund) => (id === paymentId ? null : id);
  const how = ({ refundedWith, refundNumber, refundNote }: ByHand): ByHand => ({
    refundedWith,
    refundNumber,
    refundNote,
  });
  await tx.payment.deleteMany({
    where: { ...partsOf(paymentId), id: { notIn: parts.flatMap((part) => rowOf(part) ?? []) } },
  });
  await tx.payment.update({
    where: { id: paymentId },
    data: {
      amount: centsToDecimal(own ? own.cents : leftCents),
      cardFee: centsToDecimal(leftFeeCents + (own?.feeCents ?? 0)),
      status: own ? 'REFUNDED' : 'SUCCEEDED',
      refundedAt: own ? own.at : null,
      ...how(own ?? BY_PROVIDER),
    },
  });
  for (const part of parts) {
    const id = rowOf(part);
    const data = {
      amount: centsToDecimal(part.cents),
      cardFee: centsToDecimal(part.feeCents),
      paidAt: part.at,
      refundedAt: part.at,
      ...how(part),
    };
    if (id) await tx.payment.update({ where: { id }, data });
    else
      await tx.payment.create({
        data: {
          ...{ organizationId, leaseId, ...data },
          status: 'REFUNDED',
          // The payment keeps the reference it came in with.
          providerReference: part.id ? partRef(payment, randomUUID()) : part.reference,
        },
      });
  }
}

/** A payment as it is by now, held back with its ledger until the change to it is saved. */
export async function openPayment(
  tx: Tx,
  organizationId: string,
  id: string,
): Promise<Refunds | null> {
  const where = { id, organizationId };
  const found = await tx.payment.findFirst({ where, select: { leaseId: true } });
  if (!found) return null;
  await lockLedger(tx, organizationId, found.leaseId);
  await lock(tx, `payment:${id}`);
  // Somebody can have moved it to another lease while this waited.
  const payment = await tx.payment.findFirst({ where: { ...where, leaseId: found.leaseId } });
  return payment && readRefunds(tx, payment);
}

export const tooMuch = (leftCents: Cents) =>
  new PaymentInputError(`There is only ${formatMoney(leftCents)} of it left.`, 'amount');

/** What the provider has given back of a payment in all, and how much of it was a card's fee. */
type Back = Pick<NonNullable<PaymentNews['back']>, 'refundedCents' | 'feeCents'>;

/**
 * Makes the ledger say that the provider has given back so much of a payment in all, and says whether
 * that is news. It can be less than before: money that can't be given back returns to the landlord. The
 * payment has to be locked.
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
  const { leftCents, leftFeeCents, refunds } = await readRefunds(tx, payment);
  const its = itsOwn(refunds);
  const known = sumOf(its);
  // Of what a landlord gives back at Stripe itself, nobody says how much is the fee: the rent comes first.
  const back = Math.min(refundedCents - feeCents, known + leftCents);
  if (back === known) return false;
  if (back > known) {
    const cents = back - known;
    const fee =
      cents === leftCents
        ? leftFeeCents
        : Math.min(Math.max(0, feeCents - feesOf(its)), leftFeeCents);
    await writeRefunds(tx, {
      payment,
      leftCents: leftCents - cents,
      leftFeeCents: leftFeeCents - fee,
      refunds: [{ ...BY_PROVIDER, id: null, cents, feeCents: fee, at: now, reference }, ...refunds],
    });
    return true;
  }
  // Where money comes back, a refund has failed: the one of just that amount goes first.
  let returned = known - back;
  let feesBack = feesOf(its);
  const isIt = ({ cents }: Refund) => Number(cents === returned);
  const still = new Map(refunds.map((refund) => [refund, refund]));
  for (const refund of its.toSorted((a, b) => isIt(b) - isIt(a))) {
    if (returned <= 0) break;
    const { cents, feeCents: fee } = refund;
    const stays = Math.max(0, cents - returned);
    const feeStays = stays && Math.min(fee, Math.max(0, fee - feesBack + feeCents));
    if (stays) still.set(refund, { ...refund, cents: stays, feeCents: feeStays });
    else still.delete(refund);
    returned -= cents - stays;
    feesBack -= fee - feeStays;
  }
  await writeRefunds(tx, {
    payment,
    leftCents: leftCents + known - back,
    leftFeeCents: leftFeeCents + feesOf(its) - feesBack,
    refunds: [...still.values()],
  });
  await tx.leaseEvent.create({
    data: {
      organizationId: payment.organizationId,
      leaseId: payment.leaseId,
      kind: 'NOTE',
      area: 'MONEY',
      message: `Refund didn’t go through: ${formatMoney(known - back)}`,
    },
  });
  return true;
}

/**
 * Gives an online payment back the way it came, or a part of it. As much of a card's fee goes back with
 * it: the card companies want that. For what went back outside the app, see `refunds-by-hand.ts`.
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
      const leftCents = toCents(row.amount);
      if (row.status === 'SUCCEEDED' && (input.amountCents ?? 0) > leftCents)
        throw tooMuch(leftCents);
      const plan = planRefund(
        { id: row.id, amountCents: leftCents, status: row.status },
        input.amountCents,
        idempotencyKey,
      );
      if (plan.kind === 'noop') return DUPLICATE;
      const cents = plan.refundCents;
      const feeCents = Math.round((toCents(row.cardFee) * cents) / leftCents);

      const { providerReference: chargeId } = row;
      if (!chargeId || !isOnline(row)) throw new Error('Payment was not made online');
      const provider = await providerBehind(organizationId, row.paymentMethod, {
        client: tx,
        provider: options.provider,
      });
      if (!provider)
        throw new PaymentInputError('The account it was paid to isn’t connected any more.');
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
        throw new PaymentInputError(
          'The refund didn’t go through. There may not be enough money in your online account.',
        );
      }
      const its = itsOwn((await readRefunds(tx, row)).refunds);
      const feesBack = feesOf(its) + feeCents;
      agreed = {
        cents,
        back: { refundedCents: sumOf(its) + cents + feesBack, feeCents: feesBack },
      };
      return post(tx, agreed);
    }, ONE_AT_A_TIME);
  } catch (error) {
    if (!agreed) throw error;
    // The answer took longer than the lock. The money goes back all the same.
    const refund = agreed;
    return client.$transaction((tx) => post(tx, refund));
  }
}
