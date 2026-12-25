import { Prisma, type PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { agreementText } from '@/lib/leases/core';
import { leaseAfter } from '@/lib/leases/current';
import { paymentsProvider } from '@/lib/providers';
import { unitScopeWhere, type ScopeFilter } from '@/lib/workspace/scope';
import type { PaymentsProvider } from '@/lib/providers/types';
import {
  assertCents,
  assessLateFee,
  centsToDecimal,
  chargeData,
  computeBalance,
  lateRentCents,
  manualPaymentRef,
  monthKey,
  monthRent,
  monthStart,
  addMonths,
  planLateFees,
  planOwnerPayout,
  planRefund,
  planRentCharges,
  refundRef,
  rentStartsOn,
  rentStatus,
  toCents,
  type Cents,
  type LateFeeDecision,
  type LeaseTerms,
  type LedgerCharge,
  type LedgerPayment,
  type PaidWithName,
  type PayoutPlan,
  type RentSchedule,
  type RentStatus,
} from './core';
import { cameIn } from './held-deposit';

type Tx = Prisma.TransactionClient;
type Client = PrismaClient;

// ---------------------------------------------------------------------------------------- mapping

type LeaseRow = Pick<
  LeaseTerms,
  | 'id'
  | 'startDate'
  | 'endDate'
  | 'term'
  | 'monthlyFrom'
  | 'chargedFrom'
  | 'graceDays'
  | 'rentDueDay'
  | 'status'
  | 'moveOutDate'
> & {
  monthlyRent: { toString(): string };
  lateFee: { toString(): string };
  prorateFirstMonth: boolean;
  prorateLastMonth: boolean;
};

export const leaseTerms = (lease: LeaseRow): LeaseTerms => ({
  id: lease.id,
  startDate: lease.startDate,
  endDate: lease.endDate,
  monthlyRentCents: toCents(lease.monthlyRent),
  lateFeeCents: toCents(lease.lateFee),
  graceDays: lease.graceDays,
  rentDueDay: lease.rentDueDay ?? 1,
  status: lease.status,
  moveOutDate: lease.moveOutDate,
  term: lease.term,
  monthlyFrom: lease.monthlyFrom,
  chargedFrom: lease.chargedFrom,
  prorateFirstMonth: lease.prorateFirstMonth,
  prorateLastMonth: lease.prorateLastMonth,
});

/** The leases of a home, to find the one that comes after another, and whether it is for the same tenants. */
export const homeLeases = {
  where: { status: { not: 'DRAFT' } },
  select: {
    id: true,
    status: true,
    startDate: true,
    endDate: true,
    term: true,
    moveOutDate: true,
    rentDueDay: true,
    prorateFirstMonth: true,
    chargedFrom: true,
    tenants: { select: { tenantId: true } },
  },
} satisfies Prisma.Unit$leasesArgs;
export type HomeLease = Prisma.LeaseGetPayload<{ select: (typeof homeLeases)['select'] }>;

/** Whether somebody from one lease is on the other one too. */
export const shareTenants = (...[one, other]: Pick<HomeLease, 'tenants'>[]) =>
  one.tenants.some(({ tenantId }) => other.tenants.some((tenant) => tenant.tenantId === tenantId));

/** What rent is planned from: a lease with those of its home. */
export function rentSchedule(
  lease: LeaseRow & { unit: { leases: readonly HomeLease[] } },
): RentSchedule {
  const next = leaseAfter(lease);
  const own = lease.unit.leases.find(({ id }) => id === lease.id);
  return {
    ...leaseTerms(lease),
    nextStart: next?.startDate ?? null,
    nextRent: next && own && shareTenants(own, next) ? rentStartsOn(next) : null,
  };
}

/** The same for all the leases of some homes. */
export function rentSchedules<T extends LeaseRow & HomeLease & { unitId: string }>(
  leases: readonly T[],
): Map<string, RentSchedule> {
  const homes = Map.groupBy(leases, ({ unitId }) => unitId);
  return new Map(
    leases.map((lease) => [
      lease.id,
      rentSchedule({ ...lease, unit: { leases: homes.get(lease.unitId)! } }),
    ]),
  );
}

export const toLedgerCharge = (row: {
  id: string;
  leaseId: string;
  kind: LedgerCharge['kind'];
  amount: { toString(): string };
  originalAmount?: { toString(): string } | null;
  dueDate: Date;
  coversThrough: Date | null;
  description: string | null;
}): LedgerCharge => ({
  id: row.id,
  leaseId: row.leaseId,
  kind: row.kind,
  amountCents: toCents(row.amount),
  originalCents: row.originalAmount ? toCents(row.originalAmount) : null,
  dueDate: row.dueDate,
  coversThrough: row.coversThrough,
  description: row.description,
});

export const toLedgerPayment = (row: {
  id: string;
  leaseId: string;
  amount: { toString(): string };
  status: LedgerPayment['status'];
  paidAt: Date | null;
  refundedAt: Date | null;
  createdAt: Date;
  providerReference: string | null;
  paidWith?: LedgerPayment['paidWith'];
  checkNumber?: string | null;
  note?: string | null;
}): LedgerPayment => ({
  id: row.id,
  leaseId: row.leaseId,
  amountCents: toCents(row.amount),
  status: row.status,
  paidAt: row.paidAt,
  refundedAt: row.refundedAt,
  createdAt: row.createdAt,
  providerReference: row.providerReference,
  paidWith: row.paidWith,
  checkNumber: row.checkNumber,
  note: row.note,
});

/**
 * Of some leases, those that can owe anything: more has come due on them than was paid. What a lease
 * answers for is never more than that (`owedCharges`), so nobody has to go through the other ledgers.
 */
export async function leasesBehind(
  organizationId: string,
  where: Prisma.LeaseWhereInput,
  asOf: Date,
  client: Client = db,
): Promise<string[]> {
  const lease = { AND: [where, { organizationId }] };
  const [charged, paid] = await Promise.all([
    client.charge.groupBy({
      by: ['leaseId'],
      where: { organizationId, lease, dueDate: { lte: asOf } },
      _sum: { amount: true },
    }),
    client.payment.groupBy({
      by: ['leaseId'],
      where: { organizationId, lease, status: 'SUCCEEDED' },
      _sum: { amount: true },
    }),
  ]);
  const paidCents = new Map(paid.map((row) => [row.leaseId, toCents(row._sum.amount ?? 0)]));
  return charged
    .filter((row) => toCents(row._sum.amount ?? 0) > (paidCents.get(row.leaseId) ?? 0))
    .map((row) => row.leaseId);
}

/** Serialises writers for one key for the rest of the transaction (Postgres advisory lock). */
export async function lock(tx: Tx, key: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
}

/** Holds back every charge the app would add to a lease until the transaction is done. */
export async function lockLedger(tx: Tx, organizationId: string, leaseId: string) {
  await lock(tx, `ledger:${organizationId}`);
  await lock(tx, `lease:${leaseId}`);
}

const isUniqueViolation = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

// ---------------------------------------------------------------------------------------- charges

/**
 * Creates any missing monthly rent charges for the organization's active leases. Safe to call on
 * every page load or from a scheduler: charges already present (by deterministic key) are skipped.
 */
export async function ensureRentCharges(
  organizationId: string,
  asOf: Date,
  client: Client = db,
): Promise<number> {
  return client.$transaction(async (tx) => {
    await lock(tx, `ledger:${organizationId}`);
    const leases = await tx.lease.findMany({
      where: { organizationId, status: 'ACTIVE', startDate: { lte: asOf } },
      omit: agreementText,
      include: { unit: { select: { leases: homeLeases } } },
    });
    if (!leases.length) return 0;
    const ids = leases.map((l) => l.id);
    const [charges, payments] = await Promise.all([
      tx.charge.findMany({ where: { organizationId, leaseId: { in: ids }, kind: 'RENT' } }),
      tx.payment.findMany({ where: { organizationId, leaseId: { in: ids } } }),
    ]);
    // With the time it is posted: only rent that was on the ledger in time gets a late email.
    const data = leases.flatMap((lease) =>
      planRentCharges(
        rentSchedule(lease),
        charges.filter((c) => c.leaseId === lease.id).map(toLedgerCharge),
        payments.filter((p) => p.leaseId === lease.id).map(toLedgerPayment),
        asOf,
      ).map((charge) => ({ ...chargeData(organizationId, charge), createdAt: asOf })),
    );
    if (data.length) await tx.charge.createMany({ data });
    return data.length;
  });
}

async function loadLeaseLedger(tx: Tx, organizationId: string, leaseId: string) {
  const lease = await tx.lease.findFirst({ where: { id: leaseId, organizationId } });
  if (!lease) throw new Error('Lease not found');
  const [charges, payments] = await Promise.all([
    tx.charge.findMany({ where: { organizationId, leaseId } }),
    tx.payment.findMany({ where: { organizationId, leaseId } }),
  ]);
  return {
    lease: leaseTerms(lease),
    charges: charges.map(toLedgerCharge),
    payments: payments.map(toLedgerPayment),
  };
}

/** Adds the lease's late fee for one rent month if it is due. Returns the decision either way. */
export async function applyLateFee(
  input: { organizationId: string; leaseId: string; month: string; asOf: Date },
  client: Client = db,
): Promise<LateFeeDecision> {
  const { organizationId, leaseId, month, asOf } = input;
  return client.$transaction(async (tx) => {
    await lock(tx, `lease:${leaseId}`);
    const { lease, charges, payments } = await loadLeaseLedger(tx, organizationId, leaseId);
    const decision = assessLateFee(lease, month, charges, payments, asOf);
    if (decision.eligible)
      await tx.charge.create({ data: chargeData(organizationId, decision.fee) });
    return decision;
  });
}

/** Batch version: assess every active lease. Idempotent because each fee has a per-month key. */
export async function applyAllLateFees(
  organizationId: string,
  asOf: Date,
  client: Client = db,
): Promise<number> {
  return client.$transaction(async (tx) => {
    await lock(tx, `ledger:${organizationId}`);
    const leases = await tx.lease.findMany({
      where: { organizationId, status: 'ACTIVE' },
      omit: agreementText,
    });
    let created = 0;
    for (const row of leases) {
      const [charges, payments] = await Promise.all([
        tx.charge.findMany({ where: { organizationId, leaseId: row.id } }),
        tx.payment.findMany({ where: { organizationId, leaseId: row.id } }),
      ]);
      const fees = planLateFees(
        leaseTerms(row),
        charges.map(toLedgerCharge),
        payments.map(toLedgerPayment),
        asOf,
      );
      for (const fee of fees) {
        await tx.charge.create({ data: chargeData(organizationId, fee) });
        created += 1;
      }
    }
    return created;
  });
}

// ---------------------------------------------------------------------------------------- payments

/**
 * Records money that came in outside the app. The idempotency key makes a double submit return the
 * original payment instead of recording it twice.
 */
export async function recordPayment(
  input: {
    organizationId: string;
    leaseId: string;
    amountCents: Cents;
    idempotencyKey: string;
    paidAt?: Date;
    paidWith?: PaidWithName;
    checkNumber?: string | null;
    note?: string | null;
  },
  client: Client = db,
): Promise<{ paymentId: string; duplicate: boolean }> {
  const { organizationId, leaseId, amountCents, idempotencyKey } = input;
  assertCents(amountCents);
  if (amountCents <= 0) throw new Error('Payment must be greater than zero');
  if (!idempotencyKey.trim()) throw new Error('Idempotency key required');
  const providerReference = manualPaymentRef(`${leaseId}:${idempotencyKey}`);
  const lease = await client.lease.findFirst({ where: { id: leaseId, organizationId } });
  if (!lease) throw new Error('Lease not found');
  try {
    const payment = await client.payment.create({
      data: {
        organizationId,
        leaseId,
        amount: centsToDecimal(amountCents),
        status: 'SUCCEEDED',
        providerReference,
        paidAt: input.paidAt ?? new Date(),
        paidWith: input.paidWith,
        checkNumber: input.checkNumber,
        note: input.note,
      },
    });
    return { paymentId: payment.id, duplicate: false };
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    const existing = await client.payment.findUnique({ where: { providerReference } });
    if (existing?.organizationId !== organizationId || toCents(existing.amount) !== amountCents)
      throw new Error('Idempotency key already used for a different payment');
    return { paymentId: existing.id, duplicate: true };
  }
}

/**
 * Refunds all or part of a settled payment. Provider-processed payments go through the
 * PaymentsProvider (idempotent on the same key); offline payments are only adjusted in the ledger.
 */
export async function refundPayment(
  input: {
    organizationId: string;
    paymentId: string;
    amountCents?: Cents;
    idempotencyKey: string;
  },
  options: { client?: Client; provider?: PaymentsProvider; now?: Date } = {},
): Promise<{ refundedCents: Cents; duplicate: boolean }> {
  const { client = db, now = new Date() } = options;
  const { organizationId, paymentId, idempotencyKey } = input;
  const row = await client.payment.findFirst({ where: { id: paymentId, organizationId } });
  if (!row) throw new Error('Payment not found');
  const amountCents = toCents(row.amount);
  const plan = planRefund(
    { id: row.id, amountCents, status: row.status },
    input.amountCents,
    idempotencyKey,
  );
  if (plan.kind === 'noop') return { refundedCents: 0, duplicate: true };

  const external = row.providerReference && !row.providerReference.startsWith('manual:');
  if (external) {
    const provider = options.provider ?? (await paymentsProvider(organizationId));
    await provider.refund({
      chargeId: row.providerReference as string,
      amountCents: plan.refundCents,
      idempotencyKey: refundRef(paymentId, idempotencyKey),
    });
  }

  return client.$transaction(async (tx) => {
    await lock(tx, `payment:${paymentId}`);
    const current = await tx.payment.findFirstOrThrow({ where: { id: paymentId, organizationId } });
    if (plan.kind === 'full') {
      if (current.status !== 'SUCCEEDED') return { refundedCents: 0, duplicate: true };
      await tx.payment.update({
        where: { id: paymentId },
        data: { status: 'REFUNDED', refundedAt: now },
      });
      return { refundedCents: plan.refundCents, duplicate: false };
    }
    const done = await tx.payment.findUnique({
      where: { providerReference: plan.refundReference },
    });
    if (done) return { refundedCents: 0, duplicate: true };
    if (current.status !== 'SUCCEEDED' || toCents(current.amount) !== amountCents)
      throw new Error('Payment changed; reload and try again');
    await tx.payment.update({
      where: { id: paymentId },
      data: { amount: centsToDecimal(plan.remainingCents) },
    });
    await tx.payment.create({
      data: {
        organizationId,
        leaseId: current.leaseId,
        amount: centsToDecimal(plan.refundCents),
        status: 'REFUNDED',
        providerReference: plan.refundReference,
        paidAt: now,
        refundedAt: now,
      },
    });
    return { refundedCents: plan.refundCents, duplicate: false };
  });
}

// ---------------------------------------------------------------------------------------- payouts

export type OwnerPayoutRow = PayoutPlan & {
  propertyName: string;
  ownerName: string | null;
};

async function payoutPlans(organizationId: string, month: string, client: Client) {
  const start = monthStart(month);
  const end = monthStart(addMonths(month, 1));
  const [properties, payouts] = await Promise.all([
    client.property.findMany({
      where: { organizationId, archivedAt: null },
      include: {
        owner: true,
        units: {
          include: {
            leases: {
              select: {
                payments: {
                  where: { status: 'SUCCEEDED', paidAt: { gte: start, lt: end }, ...cameIn },
                },
              },
            },
          },
        },
      },
      orderBy: { name: 'asc' },
    }),
    client.payout.findMany({ where: { organizationId } }),
  ]);
  const decoded = payouts.map((p) => ({
    status: p.status,
    propertyId: p.propertyId,
    month: p.month,
    cents: toCents(p.amount),
  }));
  return properties.map((property): OwnerPayoutRow => {
    const payments = property.units.flatMap((u) =>
      u.leases.flatMap((l) => l.payments.map(toLedgerPayment)),
    );
    const plan = planOwnerPayout({
      propertyId: property.id,
      month,
      payments,
      priorPayoutCents: decoded
        .filter((p) => p.propertyId === property.id && p.month === month && p.status !== 'failed')
        .map((p) => p.cents),
    });
    return { ...plan, propertyName: property.name, ownerName: property.owner?.name ?? null };
  });
}

export const ownerPayouts = (organizationId: string, month: string, client: Client = db) =>
  payoutPlans(organizationId, month, client);

/**
 * What the last twelve months still have for owners who were paid before, newest first. Money that is
 * recorded for a month already paid out would sit there unseen.
 */
export async function unsentPayouts(
  organizationId: string,
  asOf: Date,
  scope: Pick<ScopeFilter, 'propertyId'> = {},
  client: Client = db,
): Promise<{ month: string; readyCents: Cents }[]> {
  const rows = await client.payout.findMany({
    where: {
      organizationId,
      status: { not: 'failed' },
      month: { not: null },
      property: { archivedAt: null, ...(scope.propertyId ? { id: scope.propertyId } : {}) },
    },
    select: { propertyId: true, month: true, amount: true },
  });
  const payouts = rows.flatMap(({ propertyId, month, amount }) =>
    propertyId && month ? { propertyId, month, cents: toCents(amount) } : [],
  );
  if (!payouts.length) return [];
  const now = monthKey(asOf);
  const first = new Map<string, string>();
  for (const { propertyId, month } of payouts)
    first.set(propertyId, [first.get(propertyId) ?? month, month].sort()[0]);
  const payments = await client.payment.findMany({
    where: {
      organizationId,
      status: 'SUCCEEDED',
      paidAt: { gte: monthStart(addMonths(now, -12)), lt: monthStart(addMonths(now, 1)) },
      lease: { unit: { propertyId: { in: [...first.keys()] } } },
      ...cameIn,
    },
    select: {
      amount: true,
      paidAt: true,
      lease: { select: { unit: { select: { propertyId: true } } } },
    },
  });
  const left = new Map<string, { month: string; cents: Cents }>();
  const add = (propertyId: string, month: string, cents: Cents) => {
    if (month < first.get(propertyId)!) return;
    const key = `${month} ${propertyId}`;
    left.set(key, { month, cents: (left.get(key)?.cents ?? 0) + cents });
  };
  for (const { amount, paidAt, lease } of payments)
    add(lease.unit.propertyId, monthKey(paidAt!), toCents(amount));
  for (const { propertyId, month, cents } of payouts) add(propertyId, month, -cents);
  const months = new Map<string, Cents>();
  for (const { month, cents } of left.values())
    if (cents > 0) months.set(month, (months.get(month) ?? 0) + cents);
  return [...months]
    .map(([month, readyCents]) => ({ month, readyCents }))
    .sort((a, b) => b.month.localeCompare(a.month));
}

/**
 * Sends the ready amount of every property, or of one, to its owner through the PaymentsProvider.
 * The provider call carries a deterministic idempotency key, so re-running with unchanged money
 * sends nothing twice.
 */
export async function runOwnerPayouts(
  organizationId: string,
  month: string,
  options: { client?: Client; provider?: PaymentsProvider; propertyId?: string } = {},
): Promise<{ sent: number; totalCents: Cents }> {
  const client = options.client ?? db;
  const provider = options.provider ?? (await paymentsProvider(organizationId));
  let sent = 0;
  let totalCents = 0;
  for (const plan of await payoutPlans(organizationId, month, client)) {
    if (plan.readyCents <= 0) continue;
    if (options.propertyId && plan.propertyId !== options.propertyId) continue;
    const result = await provider.payout({
      money: { amountCents: plan.readyCents, currency: 'usd' },
      idempotencyKey: plan.idempotencyKey,
    });
    try {
      await client.payout.create({
        data: {
          organizationId,
          propertyId: plan.propertyId,
          month,
          provider: provider.name,
          providerReference: result.id,
          amount: centsToDecimal(plan.readyCents),
          status: result.status === 'succeeded' ? 'paid' : result.status,
        },
      });
      sent += 1;
      totalCents += plan.readyCents;
    } catch (error) {
      if (!isUniqueViolation(error)) throw error; // same key already recorded
    }
  }
  return { sent, totalCents };
}

// ---------------------------------------------------------------------------------------- rent roll

export type RentRollRow = {
  leaseId: string;
  tenantId: string | null;
  tenantName: string;
  initials: string;
  propertyId: string;
  propertyName: string;
  unitLabel: string;
  singleUnit: boolean;
  rentCents: Cents;
  status: RentStatus;
  outstandingCents: Cents;
  lateFeeCents: Cents;
  lateFeeEligible: boolean;
  lateFeeApplied: boolean;
  lastPaymentId: string | null;
  lastPaymentCents: Cents;
  creditCents: Cents;
};

export type PaymentsOverview = {
  month: string;
  rows: RentRollRow[];
  /** This month's rent, and how much of it is paid, whenever the money came in. */
  rentDueCents: Cents;
  rentPaidCents: Cents;
  outstandingCents: Cents;
  openCount: number;
  lateCents: Cents;
  lateCount: number;
  payouts: OwnerPayoutRow[];
  payoutReadyCents: Cents;
  /** Other months with money still to send. */
  unsent: { month: string; readyCents: Cents }[];
  recentPayouts: { id: string; amountCents: Cents; status: string; createdAt: Date }[];
};

const initialsOf = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('');

export async function loadPaymentsOverview(
  organizationId: string,
  month: string,
  asOf: Date,
  client: Client = db,
  scope: ScopeFilter = {},
  /** Home reads only the rent roll; it skips owner payout plans. */
  options: { payouts?: boolean } = {},
): Promise<PaymentsOverview> {
  const start = monthStart(month);
  const end = monthStart(addMonths(month, 1));
  const leases = await client.lease.findMany({
    where: {
      organizationId,
      status: 'ACTIVE',
      startDate: { lt: end },
      OR: [{ endDate: { gte: start } }, { term: { not: 'FIXED' } }],
      ...unitScopeWhere(scope),
    },
    omit: agreementText,
    include: {
      unit: { include: { property: true } },
      tenants: { include: { tenant: true }, orderBy: { isPrimary: 'desc' } },
      charges: true,
      payments: { orderBy: { createdAt: 'asc' } },
    },
  });

  // A month that is over shows what is still open from it or before, not what came due since.
  const dueBy = end <= asOf ? new Date(end.getTime() - 1) : asOf;
  const rows: RentRollRow[] = [];
  let rentDueCents = 0;
  let rentPaidCents = 0;
  let outstandingCents = 0;
  let lateCents = 0;
  let lateCount = 0;
  let openCount = 0;
  for (const lease of leases) {
    const terms = leaseTerms(lease);
    const charges = lease.charges.map(toLedgerCharge);
    const payments = lease.payments.map(toLedgerPayment);
    const rent = monthRent(lease.id, month, charges);
    const balance = computeBalance(charges, payments);
    // A month a lease starts or ends in may have no rent. It is listed while money is still open,
    // like the deposit; a month ahead only for what comes due in it.
    const owes = balance.allocations.some(
      ({ charge, outstandingCents: open }) =>
        open > 0 && charge.dueDate < end && (start <= asOf || charge.dueDate >= start),
    );
    if (!rent.length && !owes) continue;
    const { status, outstandingCents: unpaid } = rentStatus({
      lease: terms,
      month,
      charges,
      payments,
      asOf,
    });
    const rentCents = rent.reduce((sum, charge) => sum + charge.amountCents, 0);
    const decision = assessLateFee(terms, month, charges, payments, asOf);
    const lateFee = charges.find((c) => c.description === `late-fee:${lease.id}:${month}`);
    const tenant = lease.tenants[0]?.tenant;
    const name = tenant?.name ?? 'Unassigned tenant';
    const succeeded = payments.filter((p) => p.status === 'SUCCEEDED');
    const last = succeeded.at(-1);
    rentDueCents += rentCents;
    rentPaidCents += rentCents - unpaid;
    const due = computeBalance(charges, payments, dueBy);
    if (due.outstandingCents > 0) {
      outstandingCents += due.outstandingCents;
      openCount += 1;
    }
    if (status === 'LATE') {
      lateCents += lateRentCents(due.allocations, terms.graceDays, asOf);
      lateCount += 1;
    }
    rows.push({
      leaseId: lease.id,
      tenantId: tenant?.id ?? null,
      tenantName: name,
      initials: initialsOf(name),
      propertyId: lease.unit.property.id,
      propertyName: lease.unit.property.name,
      unitLabel: lease.unit.number,
      singleUnit: lease.unit.isImplicit,
      rentCents,
      status,
      outstandingCents: due.outstandingCents,
      lateFeeCents: terms.lateFeeCents,
      lateFeeEligible: decision.eligible,
      lateFeeApplied: Boolean(lateFee?.amountCents),
      lastPaymentId: last?.id ?? null,
      lastPaymentCents: last?.amountCents ?? 0,
      creditCents: balance.creditCents,
    });
  }
  const order: Record<RentStatus, number> = { LATE: 0, PENDING: 1, PAID: 2 };
  rows.sort(
    (a, b) => order[a.status] - order[b.status] || a.tenantName.localeCompare(b.tenantName),
  );

  const withPayouts = options.payouts !== false;
  const payouts = withPayouts
    ? (await payoutPlans(organizationId, month, client)).filter(
        (plan) => !scope.propertyId || plan.propertyId === scope.propertyId,
      )
    : [];
  const unsent = withPayouts ? await unsentPayouts(organizationId, asOf, scope, client) : [];
  const recent = withPayouts
    ? await client.payout.findMany({
        where: { organizationId },
        orderBy: { createdAt: 'desc' },
        take: 5,
      })
    : [];
  return {
    month,
    rows,
    rentDueCents,
    rentPaidCents,
    outstandingCents,
    openCount,
    lateCents,
    lateCount,
    payouts,
    payoutReadyCents: payouts.reduce((sum, p) => sum + p.readyCents, 0),
    unsent: unsent.filter((open) => open.month !== month),
    recentPayouts: recent.map((p) => ({
      id: p.id,
      amountCents: toCents(p.amount),
      status: p.status,
      createdAt: p.createdAt,
    })),
  };
}

export { monthKey };
