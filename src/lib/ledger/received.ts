import type { Payment, Prisma, PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { isOnStatement, ON_STATEMENT } from '@/lib/deposits/store';
import { agreementText } from '@/lib/leases/core';
import { nextStart, spanOf } from '@/lib/leases/current';
import { recordLeaseEvents } from '@/lib/leases/events';
import { formatDate, unitLabel } from '@/lib/properties/format';
import { actsOf } from './acts';
import { correctLateFees } from './automatic-fees';
import {
  centsToDecimal,
  isHeld,
  ledgerReach,
  monthKey,
  monthStart,
  takesPayment,
  type Cents,
  type LedgerPayment,
} from './core';
import { PaymentInputError, type PaymentInput } from './payment-input';
import { leaseLedger } from './property-ledger';
import { openPayment, partsOf, sumOf, writeRefunds, type Refunds } from './refunds';
import { describePayment, formatMoney, spanLabel, termLabel } from './statement';
import { homeLeases, recordPayment, rentSchedule, toLedgerCharge, toLedgerPayment } from './store';

/** Money a manager got outside the app: recorded, put right, or taken off again. */

export { PaymentInputError };

/** The rent a payment's date brings onto the ledger. Nobody can take it off again. */
export type AddedRent = { from: string; until: string; cents: Cents };
export type SavedPayment = { paymentId: string; duplicate: boolean } | { adds: AddedRent };

type Options = { client?: PrismaClient; now?: Date };
type Input = PaymentInput & {
  /** The first month of the rent it adds, once the manager has agreed to that. */
  addsFrom?: string;
};

export const withLedger = {
  charges: true,
  payments: true,
  unit: { select: { leases: homeLeases } },
} satisfies Prisma.LeaseInclude;
type LedgerLease = Prisma.LeaseGetPayload<{
  omit: typeof agreementText;
  include: typeof withLedger;
}>;

const YEAR_MS = 366 * 86_400_000;

/** Refuses a day that can't be right, and says when it adds rent that nobody agreed to. */
export function rentAdded(
  lease: LedgerLease,
  others: LedgerPayment[],
  { paidAt, addsFrom }: Pick<Input, 'paidAt' | 'addsFrom'>,
  now: Date,
): AddedRent | null {
  if (paidAt.getTime() < lease.startDate.getTime() - YEAR_MS)
    throw new PaymentInputError('This is more than a year before the lease starts.', 'date');
  const { added, tooEarly, from } = ledgerReach(
    rentSchedule(lease),
    lease.charges.map(toLedgerCharge),
    others,
    paidAt,
    now,
  );
  if (tooEarly) {
    const start = monthStart(from ?? monthKey(now));
    throw new PaymentInputError(`The ledger goes back to ${termLabel(start, start)}.`, 'date');
  }
  const months = added.map(({ dueDate }) => monthKey(dueDate)).sort();
  if (!months.length || months[0] === addsFrom) return null;
  return {
    from: months[0],
    until: months[months.length - 1],
    cents: added.reduce((sum, { amountCents }) => sum + amountCents, 0),
  };
}

export async function recordReceived(
  organizationId: string,
  { leaseId, key }: { leaseId: string; key: string },
  input: Input,
  { client = db, now = new Date() }: Options = {},
): Promise<SavedPayment> {
  const lease = leaseId
    ? await client.lease.findFirst({
        where: { id: leaseId, organizationId, status: { not: 'DRAFT' } },
        omit: agreementText,
        include: withLedger,
      })
    : null;
  if (!lease) throw new PaymentInputError('Choose a lease.', 'leaseId');
  const { amountCents, paidAt, paidWith, checkNumber, note } = input;
  const payments = lease.payments.map(toLedgerPayment);
  // Sent twice: the first one is there, and has paid what was owed.
  const sent = payments.find(({ providerReference }) => providerReference?.endsWith(`:${key}`));
  if (sent) {
    if (sent.amountCents === amountCents) return { paymentId: sent.id!, duplicate: true };
    throw new PaymentInputError('This payment is saved already. Close this to see it.');
  }
  const adds = rentAdded(lease, payments, input, now);
  if (adds) return { adds };
  const saved = await recordPayment(
    {
      organizationId,
      leaseId,
      idempotencyKey: key,
      amountCents,
      paidAt,
      paidWith,
      checkNumber,
      note,
    },
    client,
  );
  await correctLateFees(organizationId, leaseId, client);
  return saved;
}

export const GONE = 'This payment has changed. Reload the page.';

/** Refuses what a deposit statement has counted with. The ledger has to be locked. */
export async function keepSettled(
  tx: Prisma.TransactionClient,
  { organizationId, leaseId, createdAt }: Payment,
): Promise<void> {
  if (await isOnStatement(tx, organizationId, leaseId, createdAt))
    throw new PaymentInputError(ON_STATEMENT);
}

/** A payment that somebody entered, with what went back of it, to be put right. */
async function openEntered(
  tx: Prisma.TransactionClient,
  organizationId: string,
  paymentId: string,
): Promise<Refunds & { was: LedgerPayment }> {
  const book = await openPayment(tx, organizationId, paymentId);
  if (!book || !actsOf(toLedgerPayment(book.payment)).edit) throw new PaymentInputError(GONE);
  await keepSettled(tx, book.payment);
  // What it was when it came in.
  const amountCents = book.leftCents + sumOf(book.refunds);
  return { ...book, was: { ...toLedgerPayment(book.payment), amountCents } };
}

/** "$1,850.00 · Check 1042 · Dec 3, 2026" */
export const paymentSummary = (payment: LedgerPayment) =>
  [
    formatMoney(payment.amountCents),
    describePayment(payment),
    formatDate(payment.paidAt ?? payment.createdAt),
  ].join(' · ');

export async function changeReceived(
  { organizationId, name }: { organizationId: string; name: string },
  paymentId: string,
  input: Input,
  { client = db, now = new Date() }: Options = {},
): Promise<SavedPayment> {
  const changed = await client.$transaction(async (tx) => {
    const { was: before, ...book } = await openEntered(tx, organizationId, paymentId);
    const { payment, refunds } = book;
    const { leaseId } = payment;
    const lease = await tx.lease.findUniqueOrThrow({
      where: { id: leaseId },
      omit: agreementText,
      include: withLedger,
    });
    const others = lease.payments.filter(({ id }) => id !== paymentId).map(toLedgerPayment);
    // A deposit from before never says where the rent begins.
    const adds = isHeld(payment) ? null : rentAdded(lease, others, input, now);
    if (adds) return { adds, leaseId: null };
    const { amountCents, paidWith, checkNumber, note } = input;
    const back = sumOf(refunds);
    const returned = payment.status === 'FAILED';
    if (amountCents < back || (returned && amountCents === back))
      throw new PaymentInputError(`${formatMoney(back)} of it went back.`, 'amount');
    if (refunds.some(({ at }) => at && at < input.paidAt))
      throw new PaymentInputError('Some of it went back before this day.', 'date');
    // The same day keeps its time, and so its place among that day's payments.
    const sameDay = payment.paidAt && formatDate(payment.paidAt) === formatDate(input.paidAt);
    const paidAt = sameDay ? payment.paidAt : input.paidAt;
    const leftCents = amountCents - back;
    await tx.payment.update({
      where: { id: paymentId },
      data: {
        ...{ paidAt, paidWith, checkNumber, note },
        // One that the bank took back stays that.
        ...(returned && { amount: centsToDecimal(leftCents) }),
      },
    });
    if (!returned) await writeRefunds(tx, { ...book, leftCents });
    const [was, is] = [
      paymentSummary(before),
      paymentSummary({ ...before, amountCents, paidAt, paidWith, checkNumber }),
    ];
    if (was !== is)
      await recordLeaseEvents(tx, organizationId, leaseId, [
        {
          kind: 'NOTE',
          area: 'MONEY',
          actorName: name,
          message: `Payment changed: ${was} → ${is}`,
        },
      ]);
    return { adds: null, leaseId };
  });
  if (changed.adds) return { adds: changed.adds };
  await correctLateFees(organizationId, changed.leaseId, client);
  return { paymentId, duplicate: false };
}

/**
 * Takes a payment off that never was one, with what went back of it and the fee for its return. The
 * lease's activity keeps what it said.
 */
export async function removeReceived(
  { organizationId, name }: { organizationId: string; name: string },
  paymentId: string,
  { client = db }: Pick<Options, 'client'> = {},
): Promise<void> {
  await client.$transaction(async (tx) => {
    const { payment, refunds, was } = await openEntered(tx, organizationId, paymentId);
    await tx.charge.deleteMany({ where: { organizationId, returnedPaymentId: paymentId } });
    await tx.payment.deleteMany({
      where: { organizationId, OR: [{ id: paymentId }, partsOf(paymentId)] },
    });
    const back = sumOf(refunds);
    const what = [paymentSummary(was), ...(back ? [`${formatMoney(back)} refunded`] : [])];
    await recordLeaseEvents(tx, organizationId, payment.leaseId, [
      {
        kind: 'NOTE',
        area: 'MONEY',
        actorName: name,
        message: `Payment removed: ${what.join(' · ')}`,
      },
    ]);
  });
}

/** What a manager writes down about a payment that came in online. The tenant never sees it. */
export async function noteOnPayment(
  organizationId: string,
  paymentId: string,
  note: string | null,
  { client = db }: Pick<Options, 'client'> = {},
): Promise<void> {
  const row = await client.payment.findFirst({ where: { id: paymentId, organizationId } });
  if (!row || !actsOf(toLedgerPayment(row)).note) throw new PaymentInputError(GONE);
  await client.payment.update({ where: { id: paymentId }, data: { note } });
}

export type PayableLease = {
  id: string;
  label: string;
  active: boolean;
  /** What is due by now; below zero, their credit. */
  owesCents: Cents;
};

export const withNames = {
  unit: { include: { property: true, leases: homeLeases } },
  tenants: { include: { tenant: true }, orderBy: { isPrimary: 'desc' } },
} satisfies Prisma.LeaseInclude;
type NamedLease = Prisma.LeaseGetPayload<{
  omit: typeof agreementText;
  include: typeof withNames;
}>;

/** "Dana Ortiz · Maple Court · Unit 4B" */
export const leaseName = ({ tenants, unit }: Pick<NamedLease, 'tenants' | 'unit'>): string =>
  [tenants.map(({ tenant }) => tenant.name).join(', '), unitLabel(unit.property, unit)]
    .filter(Boolean)
    .join(' · ');

/** Leases to choose from by who lives where: those that run, then those that are over. */
export function leaseChoices<Lease extends NamedLease>(leases: Lease[], now: Date) {
  const named = new Map(leases.map((lease) => [lease, leaseName(lease)]));
  const names = [...named.values()];
  return leases
    .map((lease) => {
      const [name, active] = [named.get(lease)!, lease.status === 'ACTIVE'];
      // Two leases of the same people are told apart by their dates.
      const isPlain = active && names.filter((other) => other === name).length === 1;
      const label = isPlain ? name : `${name} · ${spanLabel(spanOf(lease, now, nextStart(lease)))}`;
      return { id: lease.id, label, active, lease };
    })
    .sort((a, b) => Number(b.active) - Number(a.active) || a.label.localeCompare(b.label));
}

/** The leases money is to be expected on: those that run, and those that are over and owe. */
export async function payableLeases(
  organizationId: string,
  where: Prisma.LeaseWhereInput = {},
  {
    client = db,
    now = new Date(),
    settled = false,
  }: Options & {
    /** With those that are over and owe nothing. Something can come in on them all the same. */
    settled?: boolean;
  } = {},
): Promise<PayableLease[]> {
  const leases = await client.lease.findMany({
    where: { AND: [where, { organizationId, status: { not: 'DRAFT' } }] },
    omit: agreementText,
    include: { ...withLedger, ...withNames },
    orderBy: { startDate: 'desc' },
  });
  const owed = new Map(leases.map((lease) => [lease.id, leaseLedger(lease, now).balanceCents]));
  const payable = leases.filter(({ id, status }) => settled || takesPayment(status, owed.get(id)!));
  return leaseChoices(payable, now).map(({ id, label, active }) => ({
    ...{ id, label, active },
    owesCents: owed.get(id)!,
  }));
}
