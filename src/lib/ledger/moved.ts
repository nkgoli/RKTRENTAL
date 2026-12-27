import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { isOnStatement } from '@/lib/deposits/store';
import { agreementText } from '@/lib/leases/core';
import { recordLeaseEvents } from '@/lib/leases/events';
import { actsOf } from './acts';
import { correctLateFees } from './automatic-fees';
import { manualPaymentRef } from './core';
import {
  GONE,
  keepSettled,
  leaseChoices,
  leaseName,
  PaymentInputError,
  paymentSummary,
  rentAdded,
  withLedger,
  withNames,
  type AddedRent,
} from './received';
import { openPayment, partsOf, sumOf } from './refunds';
import { lockLedger, toLedgerPayment } from './store';

/** A payment that was written down on the wrong lease. */

type Options = { client?: PrismaClient; now?: Date };

/** The leases that a payment can go to. Null for one that has to stay. */
export async function leasesToMoveTo(
  organizationId: string,
  paymentId: string,
  { client = db, now = new Date() }: Options = {},
): Promise<{ id: string; label: string; active: boolean }[] | null> {
  const payment = await client.payment.findFirst({ where: { id: paymentId, organizationId } });
  if (!payment || !actsOf(toLedgerPayment(payment)).move) return null;
  const leases = await client.lease.findMany({
    where: { organizationId, status: { not: 'DRAFT' }, id: { not: payment.leaseId } },
    omit: agreementText,
    include: withNames,
    orderBy: { startDate: 'desc' },
  });
  return leaseChoices(leases, now).map(({ id, label, active }) => ({ id, label, active }));
}

/** Puts it on the lease it is for, with what went back of it and the fee for its return. */
export async function movePayment(
  { organizationId, name }: { organizationId: string; name: string },
  paymentId: string,
  to: {
    leaseId: string;
    /** The first month of the rent it adds there, once the manager has agreed to that. */
    addsFrom?: string;
  },
  { client = db, now = new Date() }: Options = {},
): Promise<{ moved: true } | { adds: AddedRent }> {
  const done = await client.$transaction(async (tx) => {
    const itsLease = { id: to.leaseId, organizationId, status: { not: 'DRAFT' as const } };
    if (!(await tx.lease.count({ where: itsLease })))
      throw new PaymentInputError('Choose a lease.', 'leaseId');
    await lockLedger(tx, organizationId, to.leaseId);
    const book = await openPayment(tx, organizationId, paymentId);
    if (!book || !actsOf(toLedgerPayment(book.payment)).move) throw new PaymentInputError(GONE);
    const { payment, refunds } = book;
    await keepSettled(tx, payment);
    const leases = await tx.lease.findMany({
      where: { id: { in: [payment.leaseId, to.leaseId] }, organizationId },
      omit: agreementText,
      include: { ...withLedger, ...withNames },
    });
    const from = leases.find(({ id }) => id === payment.leaseId)!;
    const next = leases.find(({ id }) => id === to.leaseId && id !== payment.leaseId);
    if (!next) throw new PaymentInputError('Choose another lease.', 'leaseId');
    // What went back before a deposit was settled counts as a part of that deposit.
    for (const { at } of refunds)
      if (await isOnStatement(tx, organizationId, next.id, at ?? payment.createdAt))
        throw new PaymentInputError(
          'Some of it went back before the deposit statement of this lease. Reopen that first.',
          'leaseId',
        );
    const paidAt = payment.paidAt ?? payment.createdAt;
    const adds = rentAdded(
      next,
      next.payments.map(toLedgerPayment),
      { paidAt, addsFrom: to.addsFrom },
      now,
    );
    if (adds) return { adds };
    const leaseId = next.id;
    // The same key again, unless that lease has it: "2026-10" says which rent it was.
    const [, , ...key] = payment.providerReference!.split(':');
    const kept = manualPaymentRef([leaseId, ...key].join(':'));
    const isFree =
      key.length && !next.payments.some(({ providerReference }) => providerReference === kept);
    await tx.payment.updateMany({
      where: { organizationId, ...partsOf(paymentId) },
      data: { leaseId },
    });
    await tx.payment.update({
      where: { id: paymentId },
      data: {
        leaseId,
        providerReference: isFree ? kept : manualPaymentRef(`${leaseId}:${randomUUID()}`),
        paidAt,
        // It is new there: a deposit statement that was sent before didn't count with it.
        createdAt: now,
      },
    });
    await tx.charge.updateMany({
      where: { organizationId, returnedPaymentId: paymentId },
      data: { leaseId },
    });
    const what = paymentSummary({
      ...toLedgerPayment(payment),
      amountCents: book.leftCents + sumOf(refunds),
    });
    for (const [on, message] of [
      [from.id, `Payment moved to ${leaseName(next)}: ${what}`],
      [leaseId, `Payment moved from ${leaseName(from)}: ${what}`],
    ])
      await recordLeaseEvents(tx, organizationId, on, [
        { kind: 'NOTE', area: 'MONEY', actorName: name, message },
      ]);
    return { moved: true as const };
  });
  // The rent there can have been in time after all.
  if ('moved' in done) await correctLateFees(organizationId, to.leaseId, client);
  return done;
}
