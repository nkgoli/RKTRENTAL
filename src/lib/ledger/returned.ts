import type { Prisma, PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { storedDraft } from '@/lib/lease-create/lease-terms';
import { recordLeaseEvents } from '@/lib/leases/events';
import { formatDate } from '@/lib/properties/format';
import { actsOf } from './acts';
import { correctLateFees } from './automatic-fees';
import { chargeData, centsToDecimal, startOfUtcDay, toCents, type Cents } from './core';
import { parseAmount, type ReturnInput } from './payment-input';
import { GONE, keepSettled, PaymentInputError, paymentSummary } from './received';
import { openPayment, sumOf } from './refunds';
import { formatMoney } from './statement';
import { toLedgerPayment } from './store';

/**
 * A check that bounced, or a transfer that was reversed, after a manager had written it down. What it paid
 * is owed again, and the lease can ask for a fee. All of it can be undone.
 */

type Tx = Prisma.TransactionClient;
type Editor = { organizationId: string; name: string };
type Options = { client?: PrismaClient; now?: Date };

export const RETURN_FEE = 'Returned payment fee';

/** What a lease that was written here asks for when a payment comes back. */
export async function returnFeeOf(
  organizationId: string,
  paymentId: string,
  client: PrismaClient = db,
): Promise<Cents> {
  const lease = await client.lease.findFirst({
    where: { organizationId, payments: { some: { id: paymentId } } },
    select: { termsSnapshot: true, draft: { select: { data: true } } },
  });
  const written = lease && (storedDraft(lease) as { returnedPaymentFee?: unknown } | null);
  return parseAmount(String(written?.returnedPaymentFee ?? '')) ?? 0;
}

/** Charges the fee, or puts it right, and says what that changed. */
async function fitFee(
  tx: Tx,
  {
    id: returnedPaymentId,
    organizationId,
    leaseId,
  }: Record<'id' | 'organizationId' | 'leaseId', string>,
  feeCents: Cents,
  now: Date,
): Promise<string | null> {
  const charged = await tx.charge.findFirst({ where: { organizationId, returnedPaymentId } });
  const was = charged ? toCents(charged.amount) : 0;
  if (feeCents === was) return null;
  if (!charged) {
    await tx.charge.create({
      data: {
        ...chargeData(organizationId, {
          ...{ leaseId, kind: 'OTHER', amountCents: feeCents },
          ...{ dueDate: startOfUtcDay(now), description: RETURN_FEE },
        }),
        returnedPaymentId,
        createdAt: now,
      },
    });
    return `${formatMoney(feeCents)} fee`;
  }
  const where = { id: charged.id };
  if (!feeCents) await tx.charge.delete({ where });
  else
    await tx.charge.update({
      where,
      data: { amount: centsToDecimal(feeCents), originalAmount: null },
    });
  return feeCents ? `${formatMoney(was)} → ${formatMoney(feeCents)} fee` : 'no fee';
}

async function openReturned(tx: Tx, organizationId: string, paymentId: string) {
  const book = await openPayment(tx, organizationId, paymentId);
  if (!book || !actsOf(toLedgerPayment(book.payment)).returned) throw new PaymentInputError(GONE);
  await keepSettled(tx, book.payment);
  // The bank takes all of it back, also what was refunded since.
  const amountCents = book.leftCents + sumOf(book.refunds);
  return {
    payment: book.payment,
    summary: paymentSummary({ ...toLedgerPayment(book.payment), amountCents }),
  };
}

/** Says that the bank took it back, or puts right when that was and what it costs. */
export async function markReturned(
  { organizationId, name }: Editor,
  paymentId: string,
  { returnedOn, feeCents }: ReturnInput,
  { client = db, now = new Date() }: Options = {},
): Promise<void> {
  await client.$transaction(async (tx) => {
    const { payment, summary } = await openReturned(tx, organizationId, paymentId);
    if (returnedOn < startOfUtcDay(payment.paidAt ?? payment.createdAt))
      throw new PaymentInputError('This is before the payment came in.', 'date');
    const { returnedOn: before } = payment;
    await tx.payment.update({
      where: { id: paymentId },
      data: { status: 'FAILED', failure: 'returned', returnedOn },
    });
    const fee = await fitFee(tx, payment, feeCents, now);
    const moved = before && before.getTime() !== returnedOn.getTime();
    if (before && !moved && !fee) return;
    const what = [summary, `Returned ${formatDate(returnedOn)}`, ...(fee ? [fee] : [])].join(' · ');
    await recordLeaseEvents(tx, organizationId, payment.leaseId, [
      {
        kind: 'NOTE',
        area: 'MONEY',
        actorName: name,
        message: `Payment ${before ? 'changed' : 'marked as returned'}: ${what}`,
      },
    ]);
  });
}

/** The money is there after all: the fee for its return goes, and so do late fees that it had earned. */
export async function undoReturned(
  { organizationId, name }: Editor,
  paymentId: string,
  { client = db }: Pick<Options, 'client'> = {},
): Promise<void> {
  const leaseId = await client.$transaction(async (tx) => {
    const { payment, summary } = await openReturned(tx, organizationId, paymentId);
    if (!payment.returnedOn) throw new PaymentInputError(GONE);
    await tx.charge.deleteMany({ where: { organizationId, returnedPaymentId: paymentId } });
    await tx.payment.update({
      where: { id: paymentId },
      data: { status: 'SUCCEEDED', failure: null, returnedOn: null },
    });
    await recordLeaseEvents(tx, organizationId, payment.leaseId, [
      {
        kind: 'NOTE',
        area: 'MONEY',
        actorName: name,
        message: `Payment marked as received: ${summary}`,
      },
    ]);
    return payment.leaseId;
  });
  await correctLateFees(organizationId, leaseId, client);
}
