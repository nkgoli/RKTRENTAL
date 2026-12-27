import type { Prisma } from '@prisma/client';
import {
  centsToDecimal,
  chargeData,
  dayBefore,
  HELD,
  heldPaymentRef,
  KEPT,
  startOfUtcDay,
  toCents,
  type Cents,
} from './core';
import { setupKey } from './lease-setup';

/**
 * A deposit that was paid before its lease was entered. It is charged and paid on the day before the
 * lease starts, or on the day it is entered where that comes first: money goes to what is due first,
 * and it would pay the first rent otherwise.
 */

type Start = { startDate: Date };
type Amount = { toString(): string };

const earlier = (a: Date, b: Date) => (a < b ? a : b);

export async function holdDeposit(
  tx: Prisma.TransactionClient,
  organizationId: string,
  { id: leaseId, startDate }: Start & { id: string },
  amountCents: Cents,
  now: Date,
): Promise<void> {
  if (amountCents <= 0) return;
  const day = earlier(dayBefore(startDate), startOfUtcDay(now));
  await tx.charge.create({
    data: chargeData(organizationId, {
      leaseId,
      kind: 'DEPOSIT',
      amountCents,
      dueDate: day,
      description: setupKey('deposit', leaseId),
    }),
  });
  await tx.payment.create({
    data: {
      organizationId,
      leaseId,
      amount: centsToDecimal(amountCents),
      status: 'SUCCEEDED',
      providerReference: heldPaymentRef(leaseId),
      paidAt: day,
    },
  });
}

/**
 * The deposit or the first day of a lease that wasn't signed here was entered wrong. What was charged
 * for the deposit follows, and with it what was paid before; not once some of it was given back.
 */
export async function correctDeposit(
  tx: Prisma.TransactionClient,
  organizationId: string,
  lease: Start & { id: string; deposit: Amount },
  next: Start & { deposit: string },
  now: Date,
  {
    fromBefore = 0,
    wasPaid = true,
  }: {
    /** What the lease it renews has of it. */
    fromBefore?: Cents;
    /** One that is new was paid without the app. */
    wasPaid?: boolean;
  } = {},
): Promise<void> {
  const where = { organizationId, leaseId: lease.id };
  const [before, after] = [lease.deposit, next.deposit].map((deposit) =>
    Math.max(0, toCents(deposit) - fromBefore),
  );
  const key = { ...where, description: setupKey('deposit', lease.id) };
  if (!before) {
    if (wasPaid) return holdDeposit(tx, organizationId, { ...lease, ...next }, after, now);
    if (after > 0)
      await tx.charge.create({
        data: chargeData(organizationId, {
          ...{ leaseId: lease.id, kind: 'DEPOSIT', description: key.description },
          ...{ amountCents: after, dueDate: next.startDate },
        }),
      });
    return;
  }
  const charge = await tx.charge.findFirst({ where: key });
  if (!charge || toCents(charge.amount) !== before) return;
  const held = await tx.payment.findFirst({
    where: { ...where, providerReference: heldPaymentRef(lease.id) },
  });
  if (held && (held.status !== 'SUCCEEDED' || toCents(held.amount) !== before)) return;
  const ofCharge = { id: charge.id, organizationId };
  const ofPayment = { id: held?.id ?? '', organizationId };
  if (!after) {
    await tx.charge.deleteMany({ where: ofCharge });
    await tx.payment.deleteMany({ where: ofPayment });
    return;
  }
  const amount = centsToDecimal(after);
  const day = held ? earlier(charge.dueDate, dayBefore(next.startDate)) : charge.dueDate;
  await tx.charge.updateMany({ where: ofCharge, data: { amount, dueDate: day } });
  await tx.payment.updateMany({
    where: ofPayment,
    data: { amount, ...(day < charge.dueDate ? { paidAt: day } : {}) },
  });
}

/** Money that came in while the app was there. What was kept of a deposit had come in long before. */
export const cameIn = {
  OR: [
    { providerReference: null },
    {
      NOT: [{ providerReference: { endsWith: HELD } }, { providerReference: { startsWith: KEPT } }],
    },
  ],
} satisfies Prisma.PaymentWhereInput;
