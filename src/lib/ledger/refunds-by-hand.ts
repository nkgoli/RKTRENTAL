import type { Payment, Prisma, PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { isOnStatement, ON_STATEMENT } from '@/lib/deposits/store';
import { recordLeaseEvents } from '@/lib/leases/events';
import { formatDate } from '@/lib/properties/format';
import { actsOf, isRefundByHand } from './acts';
import { correctLateFees } from './automatic-fees';
import { isOnline, refundedFrom, startOfUtcDay } from './core';
import { PaymentInputError, type RefundInput } from './payment-input';
import { GONE } from './received';
import { openPayment, partRef, tooMuch, writeRefunds, type Refund, type Refunds } from './refunds';
import { formatMoney, paymentMethod } from './statement';
import { toLedgerPayment } from './store';

/**
 * Money that a manager gave back outside the app, by check or in cash: recorded, put right, or taken off
 * again. What the provider gave back is what it says (`refunds.ts`).
 */

type Tx = Prisma.TransactionClient;
type Editor = { organizationId: string; name: string };
type Options = { client?: PrismaClient; now?: Date };

const DAY_MS = 86_400_000;

/** When the ledger says that it went back: at the end of that day, or now where the day goes on. */
function momentOf({ refundedOn }: RefundInput, { payment }: Refunds, now: Date): Date {
  const [day, came] = [refundedOn.getTime(), payment.paidAt ?? payment.createdAt];
  // The provider says the hour, and by then it can be the next day in London.
  const first = startOfUtcDay(came).getTime() - (isOnline(payment) ? DAY_MS : 0);
  if (day < first) throw new PaymentInputError('This is before the payment came in.', 'date');
  const at = day > now.getTime() ? day : Math.min(now.getTime(), day + DAY_MS - 1);
  return new Date(Math.max(came.getTime(), at));
}

/** A deposit statement that was sent since has counted with the money as it was. */
async function keepSettled(tx: Tx, { payment }: Refunds, at: Date, trouble: PaymentInputError) {
  const { organizationId, leaseId } = payment;
  if (await isOnStatement(tx, organizationId, leaseId, at)) throw trouble;
}
const beforeStatement = () =>
  new PaymentInputError('This is before the deposit statement. Reopen it to add this.', 'date');

const wayOf = ({ paidWith, checkNumber, note }: RefundInput) => ({
  refundedWith: paidWith,
  refundNumber: checkNumber,
  refundNote: note,
});

/** "$50.00 · Check 2051 · Dec 10, 2026" */
const summary = ({ cents, at, refundedWith, refundNumber }: Omit<Refund, 'id' | 'reference'>) =>
  [
    formatMoney(cents),
    refundedWith &&
      paymentMethod({
        paidWith: refundedWith,
        checkNumber: refundNumber,
        providerReference: null,
      }),
    at && formatDate(at),
  ]
    .filter(Boolean)
    .join(' · ');

export async function recordRefund(
  organizationId: string,
  { paymentId, key }: { paymentId: string; key: string },
  input: RefundInput,
  { client = db, now = new Date() }: Options = {},
): Promise<{ duplicate: boolean }> {
  return client.$transaction(async (tx) => {
    const book = await openPayment(tx, organizationId, paymentId);
    if (!book || refundedFrom(book.payment)) throw new PaymentInputError(GONE);
    const { payment, leftCents, refunds } = book;
    const reference = partRef(payment, key);
    const cents = input.amountCents;
    // Sent twice, the first one is there. A payment that is gone altogether keeps no key of that.
    const same = (one: Refund) =>
      one.reference === reference ||
      (one.id === paymentId &&
        one.cents === cents &&
        one.refundedWith === input.paidWith &&
        one.refundNumber === input.checkNumber);
    if (refunds.some(same)) return { duplicate: true };
    if (payment.status === 'REFUNDED')
      throw new PaymentInputError('This payment was refunded already.');
    if (!actsOf(toLedgerPayment(payment)).refund) throw new PaymentInputError(GONE);
    if (cents > leftCents) throw tooMuch(leftCents);
    const at = momentOf(input, book, now);
    await keepSettled(tx, book, at, beforeStatement());
    const refund: Refund = { ...wayOf(input), id: null, cents, feeCents: 0, at, reference };
    await writeRefunds(tx, {
      ...book,
      leftCents: leftCents - cents,
      refunds: [refund, ...refunds],
    });
    return { duplicate: false };
  });
}

/** A refund that a manager made, and the payment it is of. */
async function openRefund(tx: Tx, organizationId: string, id: string) {
  const row = await tx.payment.findFirst({
    where: { id, organizationId },
    select: { providerReference: true },
  });
  const book = row && (await openPayment(tx, organizationId, refundedFrom(row) ?? id));
  const refund = book?.refunds.find((one) => one.id === id);
  if (!book || !refund || !isRefundByHand(book.payment, refund)) throw new PaymentInputError(GONE);
  if (book.payment.status === 'FAILED')
    throw new PaymentInputError('This payment was returned. Undo that first.');
  const at = refund.at ?? book.payment.createdAt;
  await keepSettled(tx, book, at, new PaymentInputError(ON_STATEMENT));
  return { ...book, refund };
}

const note = (tx: Tx, { organizationId, name }: Editor, { leaseId }: Payment, message: string) =>
  recordLeaseEvents(tx, organizationId, leaseId, [
    { kind: 'NOTE', area: 'MONEY', actorName: name, message },
  ]);

export async function changeRefund(
  editor: Editor,
  refundId: string,
  input: RefundInput,
  { client = db, now = new Date() }: Options = {},
): Promise<void> {
  const { organizationId } = editor;
  const { leaseId } = await client.$transaction(async (tx) => {
    const { refund, ...book } = await openRefund(tx, organizationId, refundId);
    const most = book.leftCents + refund.cents;
    if (input.amountCents > most) throw tooMuch(most);
    // The same day keeps its time.
    const sameDay = refund.at && formatDate(refund.at) === formatDate(input.refundedOn);
    const at = sameDay ? refund.at! : momentOf(input, book, now);
    if (!sameDay) await keepSettled(tx, book, at, beforeStatement());
    const next: Refund = { ...refund, ...wayOf(input), cents: input.amountCents, at };
    await writeRefunds(tx, {
      ...book,
      leftCents: most - next.cents,
      refunds: book.refunds.map((one) => (one === refund ? next : one)),
    });
    const [was, is] = [summary(refund), summary(next)];
    if (was !== is) await note(tx, editor, book.payment, `Refund changed: ${was} → ${is}`);
    return book.payment;
  });
  await correctLateFees(organizationId, leaseId, client);
}

/** Takes a refund off that never was one: the money is the landlord's again. */
export async function removeRefund(
  editor: Editor,
  refundId: string,
  { client = db }: Pick<Options, 'client'> = {},
): Promise<void> {
  const { organizationId } = editor;
  const { leaseId } = await client.$transaction(async (tx) => {
    const { refund, ...book } = await openRefund(tx, organizationId, refundId);
    await writeRefunds(tx, {
      ...book,
      leftCents: book.leftCents + refund.cents,
      refunds: book.refunds.filter((one) => one !== refund),
    });
    await note(tx, editor, book.payment, `Refund removed: ${summary(refund)}`);
    return book.payment;
  });
  await correctLateFees(organizationId, leaseId, client);
}
