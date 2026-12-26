import type { Payment, Prisma, PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { isOnStatement, ON_STATEMENT } from '@/lib/deposits/store';
import { agreementText } from '@/lib/leases/core';
import { nextStart, spanOf } from '@/lib/leases/current';
import { recordLeaseEvents } from '@/lib/leases/events';
import { formatDate, unitLabel } from '@/lib/properties/format';
import { correctLateFees } from './automatic-fees';
import {
  centsToDecimal,
  ledgerReach,
  monthKey,
  monthStart,
  owedCents,
  takesPayment,
  type Cents,
  type LedgerPayment,
} from './core';
import type { PaymentField, PaymentInput } from './payment-input';
import { leaseLedger } from './property-ledger';
import { describePayment, formatMoney, spanLabel, termLabel } from './statement';
import {
  homeLeases,
  leaseTerms,
  lockLedger,
  recordPayment,
  rentSchedule,
  toLedgerCharge,
  toLedgerPayment,
} from './store';

/** Money a manager got outside the app: recorded, put right, or taken off again. */

export class PaymentInputError extends Error {
  constructor(
    message: string,
    readonly field?: PaymentField,
  ) {
    super(message);
    this.name = 'PaymentInputError';
  }
}

/** The rent a payment's date brings onto the ledger. Nobody can take it off again. */
export type AddedRent = { from: string; until: string; cents: Cents };
export type SavedPayment = { paymentId: string; duplicate: boolean } | { adds: AddedRent };

type Options = { client?: PrismaClient; now?: Date };
type Input = PaymentInput & {
  /** The first month of the rent it adds, once the manager has agreed to that. */
  addsFrom?: string;
};

const withLedger = {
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
function rentAdded(
  lease: LedgerLease,
  others: LedgerPayment[],
  { paidAt, addsFrom }: Input,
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
  const charges = lease.charges.map(toLedgerCharge);
  if (!takesPayment(lease.status, owedCents(leaseTerms(lease), charges, payments, now)))
    throw new PaymentInputError('Nothing is owed on this lease.', 'leaseId');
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

/** Only what somebody entered, while the money is still there. */
const changeable = (organizationId: string, id: string) =>
  ({
    id,
    organizationId,
    status: 'SUCCEEDED',
    providerReference: { startsWith: 'manual:' },
  }) satisfies Prisma.PaymentWhereInput;

const GONE = 'This payment was refunded or removed.';

/** A deposit statement counted with it. */
async function keepSettled(
  tx: Prisma.TransactionClient,
  { organizationId, leaseId, createdAt }: Payment,
): Promise<void> {
  // Nobody sends one while this changes.
  await lockLedger(tx, organizationId, leaseId);
  if (await isOnStatement(tx, organizationId, leaseId, createdAt))
    throw new PaymentInputError(ON_STATEMENT);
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
    const row = await tx.payment.findFirst({
      where: changeable(organizationId, paymentId),
      include: { lease: { omit: agreementText, include: withLedger } },
    });
    if (!row) throw new PaymentInputError(GONE);
    await keepSettled(tx, row);
    const others = row.lease.payments.filter(({ id }) => id !== row.id).map(toLedgerPayment);
    const adds = rentAdded(row.lease, others, input, now);
    if (adds) return { adds, leaseId: null };
    const before = toLedgerPayment(row);
    const { amountCents, paidWith, checkNumber, note } = input;
    // The same day keeps its time, and so its place among that day's payments.
    const sameDay = row.paidAt && formatDate(row.paidAt) === formatDate(input.paidAt);
    const paidAt = sameDay ? row.paidAt : input.paidAt;
    const { count } = await tx.payment.updateMany({
      where: changeable(organizationId, paymentId),
      data: { amount: centsToDecimal(amountCents), paidAt, paidWith, checkNumber, note },
    });
    if (!count) throw new PaymentInputError(GONE);
    const [was, is] = [
      paymentSummary(before),
      paymentSummary({ ...before, amountCents, paidAt, paidWith, checkNumber }),
    ];
    if (was !== is)
      await recordLeaseEvents(tx, organizationId, row.leaseId, [
        {
          kind: 'NOTE',
          area: 'MONEY',
          actorName: name,
          message: `Payment changed: ${was} → ${is}`,
        },
      ]);
    return { adds: null, leaseId: row.leaseId };
  });
  if (changed.adds) return { adds: changed.adds };
  await correctLateFees(organizationId, changed.leaseId, client);
  return { paymentId, duplicate: false };
}

/** Takes a payment off that never was one. The lease's activity keeps what it said. */
export async function removeReceived(
  { organizationId, name }: { organizationId: string; name: string },
  paymentId: string,
  { client = db }: Pick<Options, 'client'> = {},
): Promise<void> {
  await client.$transaction(async (tx) => {
    const where = changeable(organizationId, paymentId);
    const row = await tx.payment.findFirst({ where });
    if (row) await keepSettled(tx, row);
    const { count } = row ? await tx.payment.deleteMany({ where }) : { count: 0 };
    if (!row || !count) throw new PaymentInputError(GONE);
    await recordLeaseEvents(tx, organizationId, row.leaseId, [
      {
        kind: 'NOTE',
        area: 'MONEY',
        actorName: name,
        message: `Payment removed: ${paymentSummary(toLedgerPayment(row))}`,
      },
    ]);
  });
}

export type PayableLease = {
  id: string;
  label: string;
  active: boolean;
  /** What is due by now; below zero, their credit. */
  owesCents: Cents;
};

/** The leases money can still come in on: those that run, and those that are over and owe. */
export async function payableLeases(
  organizationId: string,
  where: Prisma.LeaseWhereInput = {},
  { client = db, now = new Date() }: Options = {},
): Promise<PayableLease[]> {
  const leases = await client.lease.findMany({
    where: { AND: [where, { organizationId, status: { not: 'DRAFT' } }] },
    omit: agreementText,
    include: {
      ...withLedger,
      unit: { include: { property: true, leases: homeLeases } },
      tenants: { include: { tenant: true }, orderBy: { isPrimary: 'desc' } },
    },
    orderBy: { startDate: 'desc' },
  });
  const payable = leases.flatMap((lease) => {
    const { balanceCents } = leaseLedger(lease, now);
    if (!takesPayment(lease.status, balanceCents)) return [];
    const names = lease.tenants.map(({ tenant }) => tenant.name).join(', ');
    return {
      id: lease.id,
      name: [names, unitLabel(lease.unit.property, lease.unit)].filter(Boolean).join(' · '),
      term: spanLabel(spanOf(lease, now, nextStart(lease))),
      active: lease.status === 'ACTIVE',
      owesCents: balanceCents,
    };
  });
  return payable
    .map(({ name, term, ...lease }) => ({
      ...lease,
      // Two leases of the same people are told apart by their dates.
      label:
        lease.active && payable.filter((other) => other.name === name).length === 1
          ? name
          : `${name} · ${term}`,
    }))
    .sort((a, b) => Number(b.active) - Number(a.active) || a.label.localeCompare(b.label));
}
