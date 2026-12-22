import { Prisma, type PrismaClient } from '@prisma/client';
import { createHash } from 'node:crypto';
import { db } from '@/lib/db/client';
import { activeIntegration } from '@/lib/integrations/active';
import { currentLease, isFormerLease } from '@/lib/leases/current';
import {
  addMonths,
  centsToDecimal,
  ensureRentCharges,
  leaseTerms,
  monthKey,
  owedCharges,
  planRentCharges,
  rentDueDate,
  toCents,
  toLedgerCharge,
  toLedgerPayment,
} from '@/lib/ledger';
import { RENT_DUE_DAYS } from '@/lib/notifications/kinds';
import { paymentsProvider } from '@/lib/providers';
import type { PaymentsProvider } from '@/lib/providers/types';
import {
  buildAmountDue,
  buildReceipts,
  cardFeeCents,
  validatePayAmount,
  validateProviderToken,
  type AmountDue,
  type PayMethodType,
  type Receipt,
} from './core';

type Client = PrismaClient;

export class TenantPayError extends Error {}

/** Stable per ledger snapshot, so parallel retries cannot pick a caller-controlled provider key. */
export function serverPaymentIdempotencyKey(input: {
  organizationId: string;
  tenantId: string;
  leaseId: string;
  amountCents: number;
  method: PayMethodType;
  charges: Array<{ id?: string; amountCents: number; dueDate: Date; description?: string | null }>;
  payments: Array<{ id?: string; amountCents: number; status: string; providerReference?: string | null }>;
}): string {
  const snapshot = JSON.stringify({
    organizationId: input.organizationId,
    tenantId: input.tenantId,
    leaseId: input.leaseId,
    amountCents: input.amountCents,
    method: input.method,
    charges: input.charges
      .map((charge) => [charge.id ?? '', charge.amountCents, charge.dueDate.toISOString(), charge.description ?? ''])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    payments: input.payments
      .map((payment) => [payment.id ?? '', payment.amountCents, payment.status, payment.providerReference ?? ''])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
  });
  return `tenant-pay-${createHash('sha256').update(snapshot).digest('hex')}`;
}

export type SavedMethod = {
  id: string;
  type: PayMethodType;
  label: string;
  last4: string | null;
  provider: string;
};

export type TenantPayView = {
  leaseId: string;
  tenantId: string;
  tenantName: string;
  propertyName: string;
  unitLabel: string;
  monthlyRentCents: number;
  rentDueDay: number;
  graceDays: number;
  amountDue: AmountDue;
  /** The lease being paid is over: this is what is left of it. */
  over: boolean;
  /** Already due on the tenant's other leases, which are paid after this one. */
  alsoDueCents: number;
  receipts: Receipt[];
  methods: SavedMethod[];
  /** Follows the lease that runs today, whichever one is being paid. Null when none does. */
  autopay: { leaseId: string; enabled: boolean; paymentMethodId: string | null } | null;
  passFees: boolean;
  providerName: string;
};

const methodLabel = (type: string, last4: string | null) =>
  `${type === 'card' ? 'Card' : 'Bank transfer'}${last4 ? ` ••••${last4}` : ''}`;

async function passProcessingFees(organizationId: string, client: Client): Promise<boolean> {
  try {
    const { settings } = await activeIntegration(organizationId, 'payments', [], (args) =>
      client.providerConnection.findMany(args),
    );
    return settings.passProcessingFees;
  } catch {
    return true;
  }
}

/** The tenant's own leases: two active ones once a lease has been renewed, and the ones they left. */
async function findTenantLeases(
  client: Client,
  organizationId: string,
  tenantId: string,
  now: Date,
) {
  const leases = await client.lease.findMany({
    where: {
      organizationId,
      status: { not: 'DRAFT' },
      tenants: { some: { tenantId, organizationId } },
    },
    orderBy: { startDate: 'asc' },
    include: {
      unit: { include: { property: true } },
      tenants: { include: { tenant: true }, orderBy: { isPrimary: 'desc' } },
    },
  });
  return leases.filter((lease) => lease.status === 'ACTIVE' || isFormerLease(lease, now));
}

/** The tenant's lease by id; used by writes so a tenant with several leases pays the right one. */
async function findTenantLeaseById(
  client: Client,
  organizationId: string,
  tenantId: string,
  leaseId: string,
  status: Prisma.LeaseWhereInput['status'],
) {
  return client.lease.findFirst({
    where: {
      id: leaseId,
      organizationId,
      status,
      tenants: { some: { tenantId, organizationId } },
    },
    include: {
      unit: { include: { property: true } },
      tenants: { include: { tenant: true }, orderBy: { isPrimary: 'desc' } },
    },
  });
}

async function loadLedger(
  client: Client | Prisma.TransactionClient,
  organizationId: string,
  leaseId: string,
) {
  const [charges, payments] = await Promise.all([
    client.charge.findMany({ where: { organizationId, leaseId } }),
    client.payment.findMany({ where: { organizationId, leaseId } }),
  ]);
  return { charges: charges.map(toLedgerCharge), payments: payments.map(toLedgerPayment) };
}

type TenantLease = Awaited<ReturnType<typeof findTenantLeases>>[number];

async function openAccount(client: Client, lease: TenantLease) {
  const { charges, payments } = await loadLedger(client, lease.organizationId, lease.id);
  const ledger = { charges: owedCharges(leaseTerms(lease), charges, payments), payments };
  return { lease, ledger, due: buildAmountDue(ledger.charges, ledger.payments) };
}
type Account = Awaited<ReturnType<typeof openAccount>>;

const isOver = ({ lease }: Pick<Account, 'lease'>) => lease.status !== 'ACTIVE';
/** Something is left to pay on it besides what is on its way. */
const isOpen = ({ due }: Pick<Account, 'due'>) => due.totalDueCents > due.pendingCents;

/**
 * The first rent the ledger has yet to add, this month's when the lease begins later in it. None for
 * after the day on which the tenant wants to leave.
 */
function nextRent({ lease, ledger }: Pick<Account, 'lease' | 'ledger'>, now: Date) {
  const terms = leaseTerms(lease);
  const month = monthKey(now);
  return [month, addMonths(month, 1)]
    .flatMap((key) =>
      planRentCharges(terms, ledger.charges, ledger.payments, rentDueDate(key, terms.rentDueDay)),
    )
    .find(({ dueDate }) => !lease.moveOutDate || dueDate <= lease.moveOutDate);
}

/**
 * Charges the next rent ahead of its month, so the portal can show it and take it early (the
 * design's "Pay November rent"). It is the charge the ledger would make itself once that month
 * comes: on the lease's due day, and only while the lease runs. In the last month of a lease that
 * was renewed, it is the first rent of the new one. Says which lease has it.
 */
async function chargeNextRent(
  client: Client,
  organizationId: string,
  accounts: Account[],
  now: Date,
): Promise<string | null> {
  const [next] = accounts
    .flatMap((account) => {
      const rent = nextRent(account, now);
      return rent ? [{ lease: account.lease, rent }] : [];
    })
    .sort((a, b) => a.rent.dueDate.getTime() - b.rent.dueDate.getTime());
  if (!next) return null;
  const { lease, rent } = next;
  const daysLeft = (rent.dueDate.getTime() - now.getTime()) / 86_400_000;
  const waits = accounts.some((account) => {
    const { lines, pendingCents } = account.due;
    // Money on its way to this lease can be meant for this rent.
    if (account.lease.id === lease.id && pendingCents > 0) return true;
    if (!isOpen(account)) return false;
    // An old balance comes first until the days in which the rent is announced.
    if (isOver(account)) return daysLeft > RENT_DUE_DAYS;
    // So does whatever is due before it. What is due with it, like a deposit, is paid with it.
    return lines.some(({ dueDate }) => dueDate < rent.dueDate);
  });
  if (waits) return null;
  // Serialised per lease (same advisory lock the ledger uses): concurrent page loads in
  // dev can otherwise both see "no charge yet" and create the upcoming month twice.
  await client.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`lease:${lease.id}`}))`;
    const ledger = await loadLedger(tx, organizationId, lease.id);
    if (nextRent({ lease, ledger }, now)?.description !== rent.description) return;
    await tx.charge.create({
      data: {
        organizationId,
        leaseId: lease.id,
        kind: rent.kind,
        amount: centsToDecimal(rent.amountCents),
        dueDate: rent.dueDate,
        description: rent.description,
      },
    });
  });
  return lease.id;
}

/** What should have been paid by now, less what is on its way. */
function overdueCents(due: AmountDue, now: Date): number {
  const owed = due.lines
    .filter((line) => line.dueDate.getTime() <= now.getTime())
    .reduce((sum, line) => sum + line.outstandingCents, 0);
  return Math.max(0, owed - due.pendingCents);
}

export async function loadTenantPayView(
  organizationId: string,
  tenantId: string,
  now: Date,
  client: Client = db,
): Promise<TenantPayView | null> {
  const leases = await findTenantLeases(client, organizationId, tenantId, now);
  if (!leases.length) return null;
  const current = currentLease(
    leases.filter(({ status }) => status === 'ACTIVE'),
    now,
  );
  await ensureRentCharges(organizationId, now, client);
  let accounts = await Promise.all(leases.map((lease) => openAccount(client, lease)));
  const ahead = await chargeNextRent(client, organizationId, accounts, now);
  if (ahead)
    accounts = await Promise.all(
      accounts.map((account) =>
        account.lease.id === ahead ? openAccount(client, account.lease) : account,
      ),
    );
  // What has been owed longest comes first, so a balance from before a renewal is still payable.
  // What is left of a lease that is over comes last: it never stands in the way of the rent.
  const account =
    accounts
      .filter((one) => one.due.dueDate && isOpen(one))
      .sort(
        (a, b) =>
          Number(isOver(a)) - Number(isOver(b)) ||
          a.due.dueDate!.getTime() - b.due.dueDate!.getTime(),
      )[0] ??
    accounts.find(({ lease }) => lease.id === current?.id) ??
    accounts.find(({ due }) => due.totalDueCents > 0) ??
    accounts.at(-1)!;
  const { lease, due } = account;
  const others = accounts.filter((other) => other.lease.id !== lease.id);
  const [methodRows, autopayRow] = await Promise.all([
    client.paymentMethod.findMany({
      where: { organizationId, tenantId },
      orderBy: { createdAt: 'asc' },
    }),
    current &&
      client.autopaySetting.findUnique({
        where: { leaseId_tenantId: { leaseId: current.id, tenantId } },
      }),
  ]);
  const terms = leaseTerms(current ?? lease);
  const tenant = lease.tenants.find((t) => t.tenantId === tenantId)?.tenant;
  return {
    leaseId: lease.id,
    tenantId,
    tenantName: tenant?.name ?? 'Tenant',
    propertyName: lease.unit.property.name,
    unitLabel: lease.unit.isImplicit ? '' : lease.unit.number,
    monthlyRentCents: terms.monthlyRentCents,
    rentDueDay: terms.rentDueDay ?? 1,
    graceDays: leaseTerms(lease).graceDays,
    amountDue: due,
    over: isOver(account),
    alsoDueCents: others.reduce((sum, other) => sum + overdueCents(other.due, now), 0),
    receipts: buildReceipts([...others, account].flatMap(({ ledger }) => ledger.payments)),
    methods: methodRows.map((m) => ({
      id: m.id,
      type: m.type === 'card' ? 'card' : 'ach',
      label: methodLabel(m.type, m.last4),
      last4: m.last4,
      provider: m.provider,
    })),
    autopay: current && {
      leaseId: current.id,
      enabled: autopayRow?.enabled ?? false,
      paymentMethodId: autopayRow?.paymentMethodId ?? null,
    },
    passFees: await passProcessingFees(organizationId, client),
    providerName: 'mock',
  };
}

export type PayRentResult = {
  paymentId: string;
  status: 'SUCCEEDED' | 'PENDING';
  duplicate: boolean;
  feeCents: number;
  chargedCents: number;
  savedMethodId: string | null;
};

const isUniqueViolation = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

/**
 * Charges the provider and posts the payment to the ledger. The Payment row carries the
 * rent amount (so it settles charges oldest-first); the card fee, when passed on, is part
 * of the provider charge only. Card payments settle immediately; bank debits stay PENDING
 * until the provider webhook flips them (see ledger/webhooks applyPaymentWebhook).
 * Only the provider token crosses this boundary - never a card or account number.
 */
export async function payRent(
  input: {
    organizationId: string;
    tenantId: string;
    leaseId: string;
    amountCents: number;
    method: PayMethodType;
    /** Provider token from hosted fields, or omit and pass paymentMethodId for a saved method. */
    providerToken?: string;
    paymentMethodId?: string;
    /** Ignored for provider idempotency; retained for backwards-compatible action payloads. */
    idempotencyKey?: string;
    saveMethod?: boolean;
  },
  options: { client?: Client; provider?: PaymentsProvider; now?: Date } = {},
): Promise<PayRentResult> {
  const client = options.client ?? db;
  const now = options.now ?? new Date();
  const { organizationId, tenantId, leaseId } = input;
  // What is left of a lease that is over can still be paid.
  const lease = await findTenantLeaseById(client, organizationId, tenantId, leaseId, {
    not: 'DRAFT',
  });
  if (!lease) throw new TenantPayError('Lease not found');
  let token: string;
  let last4: string;
  if (input.paymentMethodId) {
    const saved = await client.paymentMethod.findFirst({
      where: { id: input.paymentMethodId, organizationId, tenantId },
    });
    if (!saved) throw new TenantPayError('Payment method not found');
    if ((saved.type === 'card' ? 'card' : 'ach') !== input.method)
      throw new TenantPayError('Payment method type does not match');
    token = saved.providerToken;
    last4 = saved.last4 ?? validateProviderTokenSafe(token, input.method).last4;
  } else {
    if (!input.providerToken) throw new TenantPayError('Provider-issued payment token required');
    ({ token, last4 } = validateProviderTokenSafe(input.providerToken, input.method));
  }
  await ensureRentCharges(organizationId, now, client);
  // The Pay page has already added the next rent if it can be paid. Adding it here would let the
  // second of two submits pay for it.
  const { ledger, due } = await openAccount(client, lease);
  // A double submit can arrive after the first payment settled the balance. Answering with
  // the original payment keeps the retry safe instead of reporting "nothing is due".
  if (due.totalDueCents <= 0 && Number.isSafeInteger(input.amountCents) && input.amountCents > 0) {
    const prior = ledger.payments
      .filter(
        (p) =>
          p.amountCents === input.amountCents && p.status !== 'FAILED' && p.status !== 'REFUNDED',
      )
      .sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0))[0];
    if (prior?.id) {
      const passFeesEarly = await passProcessingFees(organizationId, client);
      const fee = input.method === 'card' ? cardFeeCents(input.amountCents, passFeesEarly) : 0;
      return {
        paymentId: prior.id,
        status: prior.status === 'SUCCEEDED' ? 'SUCCEEDED' : 'PENDING',
        duplicate: true,
        feeCents: fee,
        chargedCents: input.amountCents + fee,
        savedMethodId: input.paymentMethodId ?? null,
      };
    }
  }
  const amountCents = validatePayAmountSafe(input.amountCents, due.totalDueCents);
  const passFees = await passProcessingFees(organizationId, client);
  const feeCents = input.method === 'card' ? cardFeeCents(amountCents, passFees) : 0;
  const chargedCents = amountCents + feeCents;

  const provider = options.provider ?? (await paymentsProvider(organizationId));
  const serverKey = serverPaymentIdempotencyKey({
    organizationId,
    tenantId,
    leaseId,
    amountCents,
    method: input.method,
    charges: ledger.charges,
    payments: ledger.payments,
  });
  const tenant = lease.tenants.find((t) => t.tenantId === tenantId)?.tenant;
  const customer = await provider.createCustomer({
    organizationId,
    email: tenant?.email ?? `${tenantId}@tenant.invalid`,
    name: tenant?.name ?? 'Tenant',
  });
  const result = await provider.charge({
    customerId: customer.id,
    paymentMethodToken: token,
    type: input.method,
    money: { amountCents: chargedCents, currency: 'usd' },
    idempotencyKey: serverKey,
  });
  if (result.status === 'failed' || result.status === 'requires_action')
    throw new TenantPayError('The provider could not complete this payment');

  const status = result.status === 'succeeded' ? 'SUCCEEDED' : 'PENDING';
  let paymentId: string;
  let duplicate = false;
  try {
    const payment = await client.payment.create({
      data: {
        organizationId,
        leaseId,
        amount: centsToDecimal(amountCents),
        status,
        providerReference: result.id,
        paidAt: status === 'SUCCEEDED' ? now : null,
      },
    });
    paymentId = payment.id;
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    const existing = await client.payment.findUnique({
      where: { providerReference: result.id },
    });
    if (!existing || existing.organizationId !== organizationId || existing.leaseId !== leaseId)
      throw new TenantPayError('Idempotency key already used for a different payment');
    if (toCents(existing.amount) !== amountCents)
      throw new TenantPayError('Idempotency key already used for a different payment');
    paymentId = existing.id;
    duplicate = true;
  }

  let savedMethodId: string | null = null;
  if (input.paymentMethodId) savedMethodId = input.paymentMethodId;
  else if (input.saveMethod && !duplicate) {
    savedMethodId = await savePaymentMethod(client, provider, {
      organizationId,
      tenantId,
      customerId: customer.id,
      token,
      type: input.method,
      last4,
    });
  }
  return { paymentId, status, duplicate, feeCents, chargedCents, savedMethodId };
}

function validateProviderTokenSafe(token: string, type: PayMethodType) {
  try {
    return validateProviderToken(token, type);
  } catch (error) {
    throw new TenantPayError(error instanceof Error ? error.message : 'Invalid payment token');
  }
}

function validatePayAmountSafe(amountCents: number, totalDueCents: number) {
  try {
    return validatePayAmount(amountCents, totalDueCents);
  } catch (error) {
    throw new TenantPayError(error instanceof Error ? error.message : 'Invalid amount');
  }
}

/** Stores only the provider-issued token and display metadata (last4/brand), never details. */
export async function savePaymentMethod(
  client: Client,
  provider: PaymentsProvider,
  input: {
    organizationId: string;
    tenantId: string;
    customerId: string;
    token: string;
    type: PayMethodType;
    last4: string;
  },
): Promise<string> {
  const attached = await provider.attachPaymentMethod({
    customerId: input.customerId,
    providerToken: input.token,
    type: input.type,
  });
  const existing = await client.paymentMethod.findUnique({
    where: { provider_providerToken: { provider: provider.name, providerToken: attached.id } },
  });
  if (existing) {
    if (existing.organizationId !== input.organizationId || existing.tenantId !== input.tenantId)
      throw new TenantPayError('Payment method belongs to another tenant');
    return existing.id;
  }
  const created = await client.paymentMethod.create({
    data: {
      organizationId: input.organizationId,
      tenantId: input.tenantId,
      provider: provider.name,
      providerToken: attached.id,
      type: input.type,
      last4: attached.last4 ?? input.last4,
      brand: input.type === 'card' ? 'Card' : 'Bank',
    },
  });
  return created.id;
}

/** Adds a method through the provider without charging it (the "+ Add payment method" flow). */
export async function addPaymentMethod(
  input: {
    organizationId: string;
    tenantId: string;
    method: PayMethodType;
    providerToken: string;
  },
  options: { client?: Client; provider?: PaymentsProvider } = {},
): Promise<{ methodId: string }> {
  const client = options.client ?? db;
  const { token, last4 } = validateProviderTokenSafe(input.providerToken, input.method);
  const [lease] = await findTenantLeases(
    client,
    input.organizationId,
    input.tenantId,
    new Date(),
  );
  if (!lease) throw new TenantPayError('Lease not found');
  const provider = options.provider ?? (await paymentsProvider(input.organizationId));
  const tenant = lease.tenants.find((t) => t.tenantId === input.tenantId)?.tenant;
  const customer = await provider.createCustomer({
    organizationId: input.organizationId,
    email: tenant?.email ?? `${input.tenantId}@tenant.invalid`,
    name: tenant?.name ?? 'Tenant',
  });
  const methodId = await savePaymentMethod(client, provider, {
    organizationId: input.organizationId,
    tenantId: input.tenantId,
    customerId: customer.id,
    token,
    type: input.method,
    last4,
  });
  return { methodId };
}

/** Turns autopay on or off for the tenant's lease. Enabling needs one of their saved methods. */
export async function setAutopay(
  input: {
    organizationId: string;
    tenantId: string;
    leaseId: string;
    enabled: boolean;
    paymentMethodId?: string | null;
  },
  options: { client?: Client } = {},
): Promise<{ enabled: boolean }> {
  const client = options.client ?? db;
  const lease = await findTenantLeaseById(
    client,
    input.organizationId,
    input.tenantId,
    input.leaseId,
    'ACTIVE',
  );
  if (!lease) throw new TenantPayError('Lease not found');
  const existing = await client.autopaySetting.findUnique({
    where: { leaseId_tenantId: { leaseId: input.leaseId, tenantId: input.tenantId } },
  });
  if (!input.enabled) {
    if (existing)
      await client.autopaySetting.update({
        where: { id: existing.id },
        data: { enabled: false },
      });
    return { enabled: false };
  }
  const paymentMethodId = input.paymentMethodId ?? existing?.paymentMethodId ?? null;
  if (!paymentMethodId) throw new TenantPayError('Add a payment method before turning on autopay');
  const method = await client.paymentMethod.findFirst({
    where: { id: paymentMethodId, organizationId: input.organizationId, tenantId: input.tenantId },
  });
  if (!method) throw new TenantPayError('Payment method not found');
  await client.autopaySetting.upsert({
    where: { leaseId_tenantId: { leaseId: input.leaseId, tenantId: input.tenantId } },
    create: {
      organizationId: input.organizationId,
      leaseId: input.leaseId,
      tenantId: input.tenantId,
      paymentMethodId,
      enabled: true,
      dayOfMonth: 1,
    },
    update: { paymentMethodId, enabled: true },
  });
  return { enabled: true };
}
