import type { Lease, Prisma, PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { byNumber } from '@/lib/homes/plan';
import { agreementText } from '@/lib/leases/core';
import { recordLeaseEvents } from '@/lib/leases/events';
import { formatDate, unitLabel } from '@/lib/properties/format';
import {
  centsToDecimal,
  chargeData,
  dayBefore,
  lateFeeKey,
  monthKey,
  toCents,
  type Cents,
} from './core';
import {
  daysOfGrace,
  FEE_DAYS,
  feesToAdd,
  feesToCorrect,
  lateFeeFor,
  turnedLate,
  type StoredCharge,
} from './late-fees';
import { describeCharge, formatMoney } from './statement';
import {
  ensureRentCharges,
  feeTerms,
  homeState,
  inForce,
  lockLedger,
  toLedgerCharge,
  toLedgerPayment,
} from './store';

/**
 * The late fees that the app adds by itself, for landlords who have switched that on. Which rent earns
 * one is in `late-fees.ts`. The lease's activity says when one was added, and when it was taken back.
 */

type Options = { client?: PrismaClient; now?: Date };

const withLedger = {
  ...homeState,
  charges: true,
  payments: true,
  autopayRuns: { where: { status: 'MISSED' }, select: { dueDate: true } },
} satisfies Prisma.LeaseInclude;
type LedgerLease = Prisma.LeaseGetPayload<{
  omit: typeof agreementText;
  include: typeof withLedger;
}>;

const ledgerOf = (lease: LedgerLease) =>
  [
    { ...feeTerms(lease), missed: lease.autopayRuns.map(({ dueDate }) => dueDate) },
    lease.charges.map((row): StoredCharge => ({
      ...toLedgerCharge(row),
      createdAt: row.createdAt,
      automatic: row.automatic,
    })),
    lease.payments.map(toLedgerPayment),
  ] as const;

/** Since when the app adds late fees by itself; null while it doesn't. */
export async function lateFeesFrom(
  organizationId: string,
  client: PrismaClient = db,
): Promise<Date | null> {
  const { lateFeesFrom: from } = await client.organization.findUniqueOrThrow({
    where: { id: organizationId },
    select: { lateFeesFrom: true },
  });
  return from;
}

/** Switched on, it is for rent that turns late from now on: older months are the manager's. */
export async function setLateFees(
  organizationId: string,
  on: boolean,
  { client = db, now = new Date() }: Options = {},
): Promise<void> {
  await client.organization.updateMany({
    where: { id: organizationId, lateFeesFrom: on ? null : { not: null } },
    data: { lateFeesFrom: on ? now : null },
  });
}

/** The days of grace and the fee that count, and what the lease says where its state's law differs. */
type FeeByLaw = {
  graceDays: number;
  leaseGraceDays: number;
  cents: Cents;
  leaseCents: Cents;
};
/** What a lease charges for a month's rent that isn't there in time. */
export type LeaseFee = FeeByLaw & {
  leaseId: string;
  tenant: string;
  home: string;
  /** The app adds none on this one. */
  off: boolean;
};

export function feeByLaw(
  lease: Pick<Lease, 'monthlyRent' | 'lateFee' | 'graceDays'> & {
    unit: { property: { state: string } };
  },
): FeeByLaw {
  const { state } = lease.unit.property;
  const [rent, leaseCents] = [toCents(lease.monthlyRent), toCents(lease.lateFee)];
  return {
    graceDays: daysOfGrace({ graceDays: lease.graceDays, state }),
    leaseGraceDays: lease.graceDays,
    cents: lateFeeFor({ lateFeeCents: leaseCents, state }, rent, rent),
    leaseCents,
  };
}

/** The same for every lease that rent is asked for under, home by home. */
export async function leaseFees(
  organizationId: string,
  client: PrismaClient = db,
): Promise<LeaseFee[]> {
  const leases = await client.lease.findMany({
    where: { organizationId, status: 'ACTIVE', ...inForce },
    select: {
      id: true,
      monthlyRent: true,
      lateFee: true,
      lateFeesOff: true,
      graceDays: true,
      unit: {
        select: {
          number: true,
          isImplicit: true,
          property: { select: { name: true, state: true } },
        },
      },
      tenants: {
        orderBy: [{ isPrimary: 'desc' }, { tenantId: 'asc' }],
        take: 1,
        select: { tenant: { select: { name: true } } },
      },
    },
    orderBy: { id: 'asc' },
  });
  return leases
    .map((lease): LeaseFee => ({
      leaseId: lease.id,
      tenant: lease.tenants[0]?.tenant.name ?? 'No tenant',
      home: unitLabel(lease.unit.property, lease.unit),
      off: lease.lateFeesOff,
      ...feeByLaw(lease),
    }))
    .sort((a, b) => byNumber.compare(a.home, b.home));
}

type Adding = { since: Date; now: Date };
type Job = Adding & { organizationId: string; client: PrismaClient };

/** From when on the app adds them on a lease; null where it doesn't. */
const addingOn = (
  lease: Pick<LedgerLease, 'status' | 'lateFeesOff' | 'lateFeesFrom'>,
  { since, now }: Adding,
): Adding | null =>
  lease.status !== 'ACTIVE' || lease.lateFeesOff
    ? null
    : { since: lease.lateFeesFrom && lease.lateFeesFrom > since ? lease.lateFeesFrom : since, now };

/** Brings a lease's automatic fees in line with what is known by now, and says how many it added. */
export async function fitLateFees(
  tx: Prisma.TransactionClient,
  organizationId: string,
  leaseId: string,
  adding?: Adding,
): Promise<number> {
  await lockLedger(tx, organizationId, leaseId);
  const lease = await tx.lease.findFirst({
    where: { id: leaseId, organizationId },
    omit: agreementText,
    include: withLedger,
  });
  if (!lease) return 0;
  const [terms, charges, payments] = ledgerOf(lease);
  const notes: string[] = [];
  for (const { fee, amountCents, payBy } of feesToCorrect(terms, charges, payments)) {
    const where = { id: fee.id };
    const [name, was] = [describeCharge(fee), formatMoney(fee.amountCents)];
    if (amountCents) {
      await tx.charge.update({ where, data: { amount: centsToDecimal(amountCents) } });
      notes.push(`${name} changed: ${was} → ${formatMoney(amountCents)}`);
    } else {
      await tx.charge.delete({ where });
      const why = payBy
        ? `Rent can be paid by ${formatDate(payBy)}`
        : `Rent was paid by ${formatDate(dayBefore(fee.dueDate))}`;
      notes.push(`${name} removed: ${was} · ${why}`);
    }
  }
  const from = adding && addingOn(lease, adding);
  const fees = from ? feesToAdd(terms, charges, payments, from) : [];
  for (const fee of fees)
    notes.push(
      `${describeCharge(fee)} added automatically: ${formatMoney(fee.amountCents)} · Rent was due by ${formatDate(dayBefore(fee.dueDate))}`,
    );
  if (fees.length)
    await tx.charge.createMany({
      data: fees.map((fee) => ({
        ...chargeData(organizationId, fee),
        automatic: true,
        createdAt: adding!.now,
      })),
    });
  await recordLeaseEvents(
    tx,
    organizationId,
    leaseId,
    notes.map((message) => ({ kind: 'NOTE', area: 'MONEY', message })),
  );
  return fees.length;
}

/**
 * Takes back what the app added on a lease and it didn't earn after all, now that a payment or a charge
 * has changed: a check that arrived in time can be entered days later.
 */
export async function correctLateFees(
  organizationId: string,
  leaseId: string,
  client: PrismaClient = db,
): Promise<void> {
  const added = await client.charge.count({
    where: { organizationId, leaseId, automatic: true, amount: { gt: 0 } },
  });
  if (added) await client.$transaction((tx) => fitLateFees(tx, organizationId, leaseId));
}

/** The leases with rent that turned late in the last days and has no fee, or one from the app. */
async function leasesToCheck({ organizationId, client, since, now }: Job): Promise<string[]> {
  const after = new Date(now.getTime() - FEE_DAYS * 86_400_000);
  const rents = await client.charge.findMany({
    where: {
      organizationId,
      kind: 'RENT',
      amount: { gt: 0 },
      dueDate: { lte: now },
      OR: [{ dueDate: { gte: after } }, { payBy: { gte: after } }],
      lease: { status: 'ACTIVE', lateFee: { gt: 0 }, ...inForce },
    },
    select: {
      leaseId: true,
      dueDate: true,
      payBy: true,
      lease: {
        select: {
          ...{ status: true, lateFeesOff: true, lateFeesFrom: true, graceDays: true },
          ...homeState,
        },
      },
    },
  });
  const late = rents.filter(({ lease, ...rent }) => {
    const adding = addingOn(lease, { since, now });
    const { state } = lease.unit.property;
    return adding && turnedLate({ graceDays: lease.graceDays, state }, rent, adding);
  });
  if (!late.length) return [];
  const keyOf = ({ leaseId, dueDate }: (typeof rents)[number]) =>
    lateFeeKey(leaseId, monthKey(dueDate));
  const fees = await client.charge.findMany({
    where: { organizationId, description: { in: late.map(keyOf) } },
    select: { description: true, automatic: true, amount: true },
  });
  // One that a manager added or let go is theirs.
  const settled = new Set(
    fees.flatMap((fee) => (fee.automatic && !fee.amount.isZero() ? [] : fee.description)),
  );
  return [...new Set(late.flatMap((rent) => (settled.has(keyOf(rent)) ? [] : rent.leaseId)))];
}

/** Adds one landlord's late fees that are due by now, and says how many there were. */
export async function addLateFees(
  organizationId: string,
  { client = db, now = new Date() }: Options = {},
): Promise<number> {
  const since = await lateFeesFrom(organizationId, client);
  if (!since) return 0;
  await ensureRentCharges(organizationId, now, client);
  const ids = await leasesToCheck({ organizationId, client, since, now });
  if (!ids.length) return 0;
  // Most of them were paid in time. Only the others need their ledger held back.
  const leases = await client.lease.findMany({
    where: { organizationId, id: { in: ids } },
    omit: agreementText,
    include: withLedger,
    orderBy: { id: 'asc' },
  });
  let added = 0;
  for (const lease of leases)
    try {
      const ledger = ledgerOf(lease);
      const adding = addingOn(lease, { since, now });
      if ((adding && feesToAdd(...ledger, adding).length) || feesToCorrect(...ledger).length)
        added += await client.$transaction((tx) =>
          fitLateFees(tx, organizationId, lease.id, { since, now }),
        );
    } catch (error) {
      // One lease's trouble is not another's.
      console.error('A late fee could not be added', error);
    }
  return added;
}

/** One round: the late fees of every landlord who has them added. */
export async function addDueLateFees({ client = db, now = new Date() }: Options = {}) {
  const landlords = await client.organization.findMany({
    where: { lateFeesFrom: { not: null } },
    select: { id: true },
    orderBy: { id: 'asc' },
  });
  for (const { id } of landlords)
    try {
      await addLateFees(id, { client, now });
    } catch (error) {
      console.error('Late fees could not be added', error);
    }
}
