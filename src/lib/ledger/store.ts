import { Prisma, type PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { agreementText } from '@/lib/leases/core';
import { goesOn, goOnTogether, leaseAfter, onLease, type LeasePeople } from '@/lib/leases/current';
import { providerOf } from '@/lib/payments/provider';
import { unitScopeWhere, type ScopeFilter } from '@/lib/workspace/scope';
import type { PaymentsProvider } from '@/lib/providers/types';
import {
  assertCents,
  cameAt,
  centsToDecimal,
  chargeData,
  computeBalance,
  lateRentCents,
  manualPaymentRef,
  monthKey,
  monthRent,
  monthStart,
  addMonths,
  planOwnerPayout,
  planRentCharges,
  readComing,
  readSteps,
  rentStartsOn,
  rentStatus,
  rentTerms,
  startOfUtcDay,
  toCents,
  type Cents,
  type LeaseTerms,
  type LedgerCharge,
  type LedgerPayment,
  type PaidWithName,
  type PayoutPlan,
  type RentExtra,
  type RentSchedule,
  type RentStatus,
} from './core';
import { actsOf } from './acts';
import { storedExtras } from './extras';
import { cameIn } from './held-deposit';
import { assessLateFee, type FeeLease, type LateFeeDecision } from './late-fees';
import { BY_HAND, sentPayouts, type SentPayout } from './payouts';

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
  | 'status'
  | 'moveOutDate'
> & {
  monthlyRent: { toString(): string };
  lateFee: { toString(): string };
  prorateFirstMonth: boolean;
  prorateLastMonth: boolean;
  rentDueDay: number;
  rentSteps: Prisma.JsonValue;
  rentExtras: Prisma.JsonValue;
  comingRent: Prisma.JsonValue;
};

export const leaseTerms = (lease: LeaseRow): LeaseTerms => ({
  id: lease.id,
  startDate: lease.startDate,
  endDate: lease.endDate,
  ...rentTerms(lease),
  coming: readComing(lease.comingRent),
  lateFeeCents: toCents(lease.lateFee),
  graceDays: lease.graceDays,
  status: lease.status,
  moveOutDate: lease.moveOutDate,
  term: lease.term,
  monthlyFrom: lease.monthlyFrom,
  chargedFrom: lease.chargedFrom,
  prorateFirstMonth: lease.prorateFirstMonth,
  prorateLastMonth: lease.prorateLastMonth,
});

/** What is charged with the rent, or taken off it, the way a lease stores it. */
export const extrasColumn = (extras: readonly RentExtra[]) => ({
  rentExtras: storedExtras(extras) ?? Prisma.DbNull,
});

/** The state of a lease's home, whose law limits what can be charged. */
export const homeState = {
  unit: { select: { property: { select: { state: true } } } },
} satisfies Prisma.LeaseInclude;
export const feeTerms = (
  lease: LeaseRow & { unit: { property: { state: string } } },
): FeeLease => ({ ...leaseTerms(lease), state: lease.unit.property.state });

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
    rentSteps: true,
    prorateFirstMonth: true,
    chargedFrom: true,
    tenants: onLease,
    formerTenants: onLease,
  },
} satisfies Prisma.Unit$leasesArgs;
export type HomeLease = Prisma.LeaseGetPayload<{ select: (typeof homeLeases)['select'] }>;

/** Whether two leases of a home are for the same people, whichever of them came first. */
export const shareTenants = (one: LeasePeople, other: LeasePeople): boolean =>
  one.startDate <= other.startDate ? goOnTogether(one, other) : goOnTogether(other, one);

/** The first day that a lease of a home charges rent for. */
export const firstRent = (
  lease: Pick<
    HomeLease,
    'startDate' | 'rentDueDay' | 'rentSteps' | 'prorateFirstMonth' | 'chargedFrom'
  >,
): Date => rentStartsOn({ ...lease, steps: readSteps(lease.rentSteps) });

/**
 * When the next lease of a home takes rent over: with its first day, or for the same tenants with the
 * first day it charges, `nextRent`. One that was entered long after it began can charge from later on,
 * and what went on from month to month did so until then.
 */
export function takenOver(
  lease: Pick<LeaseTerms, 'status' | 'term' | 'moveOutDate'>,
  next: Pick<HomeLease, 'startDate' | 'chargedFrom'>,
  nextRent: Date | null,
): { nextStart: Date; nextRent: Date | null } {
  const stayed = goesOn(lease) && (lease.status === 'ACTIVE' || !lease.moveOutDate);
  const late = nextRent && stayed && next.chargedFrom && next.chargedFrom > next.startDate;
  return { nextStart: late ? next.chargedFrom! : next.startDate, nextRent };
}

/** What rent is planned from: a lease with those of its home. */
export function rentSchedule(
  lease: LeaseRow & { unit: { leases: readonly HomeLease[] } },
): RentSchedule {
  const next = leaseAfter(lease);
  const own = lease.unit.leases.find(({ id }) => id === lease.id);
  if (!next) return { ...leaseTerms(lease), nextStart: null, nextRent: null };
  const nextRent = own && shareTenants(own, next) ? firstRent(next) : null;
  return { ...leaseTerms(lease), ...takenOver(lease, next, nextRent) };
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
  payBy: Date | null;
  coversThrough: Date | null;
  description: string | null;
  returnedPaymentId?: string | null;
  depositReturnId: string | null;
}): LedgerCharge => ({
  id: row.id,
  leaseId: row.leaseId,
  kind: row.kind,
  amountCents: toCents(row.amount),
  originalCents: row.originalAmount ? toCents(row.originalAmount) : null,
  dueDate: row.dueDate,
  payBy: row.payBy,
  coversThrough: row.coversThrough,
  description: row.description,
  returnedPaymentId: row.returnedPaymentId,
  depositReturnId: row.depositReturnId,
});

export const toLedgerPayment = (row: {
  id: string;
  leaseId: string;
  amount: { toString(): string };
  cardFee?: { toString(): string };
  status: LedgerPayment['status'];
  paidAt: Date | null;
  refundedAt: Date | null;
  refundedWith?: LedgerPayment['refundedWith'];
  refundNumber?: string | null;
  refundNote?: string | null;
  createdAt: Date;
  providerReference: string | null;
  paymentMethodId?: string | null;
  autopayRunId?: string | null;
  failure?: string | null;
  paidWith?: LedgerPayment['paidWith'];
  checkNumber?: string | null;
  note?: string | null;
  returnedOn?: Date | null;
  answeredByHand?: boolean;
  depositReturnId: string | null;
}): LedgerPayment => ({
  id: row.id,
  leaseId: row.leaseId,
  amountCents: toCents(row.amount),
  cardFeeCents: toCents(row.cardFee ?? 0),
  status: row.status,
  paidAt: row.paidAt,
  refundedAt: row.refundedAt,
  refundedWith: row.refundedWith,
  refundNumber: row.refundNumber,
  refundNote: row.refundNote,
  createdAt: row.createdAt,
  providerReference: row.providerReference,
  paymentMethodId: row.paymentMethodId,
  autopayRunId: row.autopayRunId,
  failure: row.failure,
  paidWith: row.paidWith,
  checkNumber: row.checkNumber,
  note: row.note,
  returnedOn: row.returnedOn,
  answeredByHand: row.answeredByHand,
  depositReturnId: row.depositReturnId,
});

/** Every charge but a deposit that is settled: no money goes to that one, and nobody owes it. */
export const unsettled = {
  NOT: { kind: 'DEPOSIT', depositReturnId: { not: null } },
} satisfies Prisma.ChargeWhereInput;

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
      where: {
        organizationId,
        lease,
        dueDate: { lte: asOf },
        ...unsettled,
      },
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

/** Nobody is asked for rent under a lease that is still waiting for its first signatures. */
export const inForce = {
  OR: [
    { agreements: { none: {} } },
    { agreements: { some: { signedAt: { not: null } } } },
    { payments: { some: { status: 'SUCCEEDED' } } },
  ],
} satisfies Prisma.LeaseWhereInput;

/** How long a transaction waits for its turn, and for a provider that has to answer in the middle of it. */
export const ONE_AT_A_TIME = { maxWait: 10_000, timeout: 60_000 };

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

/** The same for one lease, inside a transaction that holds its ledger. */
export async function postRent(
  tx: Tx,
  organizationId: string,
  lease: RentSchedule,
  asOf: Date,
): Promise<void> {
  if (lease.startDate > asOf) return;
  const where = { organizationId, leaseId: lease.id };
  const [charges, payments] = await Promise.all([
    tx.charge.findMany({ where: { ...where, kind: 'RENT' } }),
    tx.payment.findMany({ where }),
  ]);
  const data = planRentCharges(
    lease,
    charges.map(toLedgerCharge),
    payments.map(toLedgerPayment),
    asOf,
  ).map((charge) => ({ ...chargeData(organizationId, charge), createdAt: asOf }));
  if (data.length) await tx.charge.createMany({ data });
}

/** Adds the lease's late fee for one rent month if it is due. Returns the decision either way. */
export async function applyLateFee(
  input: { organizationId: string; leaseId: string; month: string; asOf: Date },
  client: Client = db,
): Promise<LateFeeDecision> {
  const { organizationId, leaseId, month, asOf } = input;
  return client.$transaction(async (tx) => {
    await lockLedger(tx, organizationId, leaseId);
    const lease = await tx.lease.findFirst({
      where: { id: leaseId, organizationId },
      omit: agreementText,
      include: { ...homeState, charges: true, payments: true },
    });
    if (!lease) throw new Error('Lease not found');
    const decision = assessLateFee(
      feeTerms(lease),
      month,
      lease.charges.map(toLedgerCharge),
      lease.payments.map(toLedgerPayment),
      asOf,
    );
    if (decision.eligible)
      await tx.charge.create({ data: chargeData(organizationId, decision.fee) });
    return decision;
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

// ---------------------------------------------------------------------------------------- payouts

export type OwnerPayoutRow = PayoutPlan & {
  propertyName: string;
  ownerName: string | null;
};

async function payoutPlans(
  organizationId: string,
  month: string,
  client: Client,
  asOf = new Date(),
) {
  const start = monthStart(month);
  const end = monthStart(addMonths(month, 1));
  const [properties, otherIncome, payouts] = await Promise.all([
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
    // What is dated ahead hasn't come in yet.
    client.otherIncome.groupBy({
      by: ['propertyId'],
      where: { organizationId, receivedOn: { gte: start, lt: end, lte: startOfUtcDay(asOf) } },
      _sum: { amount: true },
    }),
    client.payout.findMany({
      where: { organizationId, month },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    }),
  ]);
  const paidOut = Map.groupBy(payouts, ({ propertyId }) => propertyId);
  const others = new Map(
    otherIncome.map(({ propertyId, _sum }) => [propertyId, toCents(_sum.amount ?? 0)]),
  );
  return properties.map((property): OwnerPayoutRow => {
    const payments = property.units.flatMap((u) =>
      u.leases.flatMap((l) => l.payments.map(toLedgerPayment)),
    );
    const plan = planOwnerPayout({
      propertyId: property.id,
      month,
      payments,
      otherIncomeCents: others.get(property.id),
      payouts: (paidOut.get(property.id) ?? []).map(({ id, amount, keptAmount, status }) => ({
        id,
        amountCents: toCents(amount),
        keptCents: toCents(keptAmount),
        status,
      })),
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
    select: { propertyId: true, month: true, amount: true, keptAmount: true },
  });
  const payouts = rows.flatMap(({ propertyId, month, amount, keptAmount }) =>
    propertyId && month ? { propertyId, month, cents: toCents(amount) + toCents(keptAmount) } : [],
  );
  if (!payouts.length) return [];
  const now = monthKey(asOf);
  const since = monthStart(addMonths(now, -12));
  const first = new Map<string, string>();
  for (const { propertyId, month } of payouts)
    first.set(propertyId, [first.get(propertyId) ?? month, month].sort()[0]);
  const paidBefore = { propertyId: { in: [...first.keys()] } };
  const [payments, otherIncome] = await Promise.all([
    client.payment.findMany({
      where: {
        organizationId,
        status: 'SUCCEEDED',
        paidAt: { gte: since, lt: monthStart(addMonths(now, 1)) },
        lease: { unit: paidBefore },
        ...cameIn,
      },
      select: {
        amount: true,
        paidAt: true,
        lease: { select: { unit: { select: { propertyId: true } } } },
      },
    }),
    client.otherIncome.findMany({
      where: {
        organizationId,
        ...paidBefore,
        receivedOn: { gte: since, lte: startOfUtcDay(asOf) },
      },
      select: { propertyId: true, amount: true, receivedOn: true },
    }),
  ]);
  const left = new Map<string, { month: string; cents: Cents }>();
  const add = (propertyId: string, month: string, cents: Cents) => {
    if (month < first.get(propertyId)!) return;
    const key = `${month} ${propertyId}`;
    left.set(key, { month, cents: (left.get(key)?.cents ?? 0) + cents });
  };
  for (const { amount, paidAt, lease } of payments)
    add(lease.unit.propertyId, monthKey(paidAt!), toCents(amount));
  for (const { propertyId, receivedOn, amount } of otherIncome)
    add(propertyId, monthKey(receivedOn), toCents(amount));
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
 * sends nothing twice. A provider that can't do that, like Stripe with the landlord's own account, has
 * them pay the owner themselves: then this records that they did.
 */
export async function runOwnerPayouts(
  organizationId: string,
  month: string,
  options: { client?: Client; provider?: PaymentsProvider; propertyId?: string } = {},
): Promise<{ sent: number; totalCents: Cents }> {
  const client = options.client ?? db;
  const provider = await providerOf(organizationId, { client, provider: options.provider });
  let sent = 0;
  let totalCents = 0;
  for (const plan of await payoutPlans(organizationId, month, client)) {
    if (plan.readyCents <= 0) continue;
    if (options.propertyId && plan.propertyId !== options.propertyId) continue;
    const key = plan.idempotencyKey;
    const money = { amountCents: plan.readyCents, currency: 'usd' } as const;
    const result = provider?.payout
      ? { by: provider.name, ...(await provider.payout({ money, key })) }
      : { by: BY_HAND, id: `manual:${key}`, status: 'paid' };
    try {
      await client.payout.create({
        data: {
          organizationId,
          propertyId: plan.propertyId,
          month,
          provider: result.by,
          providerReference: result.id,
          amount: centsToDecimal(plan.readyCents),
          status: result.status,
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
  /** What a late fee added now comes to; 0 where none can be. */
  lateFeeCents: Cents;
  lateFeeApplied: boolean;
  /** The last one that can go back. */
  lastPaymentId: string | null;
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
  /** What was sent of this month's rent already. */
  sent: SentPayout[];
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
    const terms = feeTerms(lease);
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
      lateFeeCents: decision.eligible ? decision.fee.amountCents : 0,
      lateFeeApplied: Boolean(lateFee?.amountCents),
      lastPaymentId:
        payments
          .filter((payment) => actsOf(payment).refund)
          .toSorted((a, b) => cameAt(a) - cameAt(b))
          .at(-1)?.id ?? null,
      creditCents: balance.creditCents,
    });
  }
  const order: Record<RentStatus, number> = { LATE: 0, PENDING: 1, PAID: 2 };
  rows.sort(
    (a, b) => order[a.status] - order[b.status] || a.tenantName.localeCompare(b.tenantName),
  );

  const withPayouts = options.payouts !== false;
  const payouts = withPayouts
    ? (await payoutPlans(organizationId, month, client, asOf)).filter(
        (plan) => !scope.propertyId || plan.propertyId === scope.propertyId,
      )
    : [];
  const unsent = withPayouts ? await unsentPayouts(organizationId, asOf, scope, client) : [];
  const sent = withPayouts ? await sentPayouts(organizationId, month, scope, client) : [];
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
    sent,
  };
}

export { monthKey };
