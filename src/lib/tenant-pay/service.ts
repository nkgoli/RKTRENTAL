import { Prisma, type PrismaClient } from '@prisma/client';
import { createHash } from 'node:crypto';
import { db } from '@/lib/db/client';
import { activeIntegration } from '@/lib/integrations/active';
import { agreementText } from '@/lib/leases/core';
import { currentLease, isFormerLease } from '@/lib/leases/current';
import {
  addMonths,
  centsToDecimal,
  chargeData,
  computeBalance,
  ensureRentCharges,
  feeTerms,
  homeLeases,
  lateFeeKey,
  leaseTerms,
  lock,
  missingRent,
  monthKey,
  onItsWay,
  owedCharges,
  planRentCharges,
  rentDueDate,
  rentSchedule,
  settledCents,
  toCents,
  toLedgerCharge,
  toLedgerPayment,
  type PaymentStatusName,
} from '@/lib/ledger';
import { lateFeesFrom } from '@/lib/ledger/automatic-fees';
import { daysOfGrace, feeAhead, monthOf } from '@/lib/ledger/late-fees';
import { RENT_DUE_DAYS } from '@/lib/notifications/kinds';
import { paymentsProvider } from '@/lib/providers';
import type { PaymentResult, PaymentsProvider } from '@/lib/providers/types';
import {
  buildAmountDue,
  buildReceipts,
  cardFeeCents,
  lastRentPaid,
  validatePayAmount,
  validateProviderToken,
  type AmountDue,
  type PayMethodType,
  type Receipt,
} from './core';

type Client = PrismaClient;
type Reader = Client | Prisma.TransactionClient;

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

/** What a Pay page asks for. A payment is only taken while that is still what is due. */
const askedFor = ({ lines, pendingCents }: AmountDue) =>
  createHash('sha256')
    .update(JSON.stringify([pendingCents, lines.map((l) => [l.chargeId, l.outstandingCents])]))
    .digest('hex');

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
  graceDays: number;
  /** What the first rent that is open costs more after a day; null once that is added. */
  lateFee: { chargeId?: string; cents: number; after: Date; automatic: boolean } | null;
  amountDue: AmountDue;
  /** Goes back with the payment, see `payRent`. */
  asked: string;
  /** The lease being paid is over: this is what is left of it. */
  over: boolean;
  /** Already due on the tenant's other leases, which are paid after this one. */
  alsoDueCents: number;
  /** The last rent that is paid, or will be once the money on its way has arrived. */
  settled: { dueDate: Date; way: boolean } | null;
  /** The first rent that isn't charged yet, while a lease goes on. */
  next: { dueDate: Date; amountCents: number } | null;
  receipts: Receipt[];
  methods: SavedMethod[];
  /** They had switched autopay on and have yet to read that it is gone. It never took a payment. */
  hadAutopay: boolean;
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

const withHome = {
  unit: { include: { property: true, leases: homeLeases } },
  tenants: { include: { tenant: true }, orderBy: { isPrimary: 'desc' } },
} satisfies Prisma.LeaseInclude;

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
    omit: agreementText,
    include: withHome,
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
    omit: agreementText,
    include: withHome,
  });
}

async function loadLedger(client: Reader, organizationId: string, leaseId: string) {
  const [charges, payments] = await Promise.all([
    client.charge.findMany({ where: { organizationId, leaseId } }),
    client.payment.findMany({ where: { organizationId, leaseId } }),
  ]);
  return { charges: charges.map(toLedgerCharge), payments: payments.map(toLedgerPayment) };
}

type TenantLease = Awaited<ReturnType<typeof findTenantLeases>>[number];

async function openAccount(client: Reader, lease: TenantLease) {
  const { charges, payments } = await loadLedger(client, lease.organizationId, lease.id);
  const ledger = { charges: owedCharges(leaseTerms(lease), charges, payments), payments };
  return { lease, ledger, due: buildAmountDue(ledger.charges, ledger.payments) };
}
type Account = Awaited<ReturnType<typeof openAccount>>;

const isOver = ({ lease }: Pick<Account, 'lease'>) => lease.status !== 'ACTIVE';

/**
 * The first rent the ledger has yet to add, this month's when the lease begins later in it. None for
 * after the day on which the tenant wants to leave.
 */
function nextRent({ lease, ledger }: Pick<Account, 'lease' | 'ledger'>, now: Date) {
  const terms = rentSchedule(lease);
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
    // What is due with it, like a deposit, is paid with it.
    const before = lines.filter(
      (line) => line.leftCents > 0 && (isOver(account) || line.dueDate < rent.dueDate),
    );
    // Rent from before comes first, and other balances until the days in which this is announced.
    if (!isOver(account) && before.some(({ kind }) => kind === 'RENT')) return true;
    return before.length > 0 && daysLeft > RENT_DUE_DAYS;
  });
  if (waits) return null;
  // Serialised per lease (same advisory lock the ledger uses): concurrent page loads in
  // dev can otherwise both see "no charge yet" and create the upcoming month twice.
  await client.$transaction(async (tx) => {
    await lock(tx, `lease:${lease.id}`);
    const ledger = await loadLedger(tx, organizationId, lease.id);
    if (nextRent({ lease, ledger }, now)?.description !== rent.description) return;
    await tx.charge.create({ data: chargeData(organizationId, rent) });
  });
  return lease.id;
}

/** The first rent to come that none of the leases has been charged yet, less what was paid ahead. */
function rentAhead(accounts: Account[], now: Date): TenantPayView['next'] {
  const month = monthKey(now);
  const [next] = accounts
    .flatMap(({ lease, ledger: { charges, payments } }) => {
      const charged = charges.reduce((sum, { amountCents }) => sum + amountCents, 0);
      let ahead = Math.max(0, settledCents(onItsWay(payments)) - charged);
      return missingRent(rentSchedule(lease), charges, month, addMonths(month, 12))
        .filter(
          ({ dueDate }) => dueDate > now && (!lease.moveOutDate || dueDate <= lease.moveOutDate),
        )
        .flatMap(({ dueDate, amountCents }) => {
          const left = amountCents - ahead;
          ahead = Math.max(0, -left);
          return left > 0 ? [{ dueDate, amountCents: left }] : [];
        });
    })
    .sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime());
  return next ?? null;
}

/** What the lease adds to the first rent that is open, unless it has. */
function lateFeeOf({ lease, ledger }: Account, automatic: boolean): TenantPayView['lateFee'] {
  const terms = feeTerms(lease);
  const { charges, payments } = ledger;
  const rent = computeBalance(charges, onItsWay(payments)).allocations.find(
    ({ charge, outstandingCents }) => outstandingCents > 0 && monthOf(charge),
  );
  const added = rent && lateFeeKey(lease.id, monthOf(rent.charge)!);
  if (!rent || charges.some(({ description }) => description === added)) return null;
  const fee = feeAhead(terms, rent);
  return fee && { chargeId: rent.charge.id, ...fee, automatic };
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
      .filter(({ due }) => due.dueDate)
      .sort(
        (a, b) =>
          Number(isOver(a)) - Number(isOver(b)) ||
          a.due.dueDate!.getTime() - b.due.dueDate!.getTime(),
      )[0] ??
    accounts.find(({ lease }) => lease.id === current?.id) ??
    accounts.find(({ due }) => due.pendingCents > 0) ??
    accounts.at(-1)!;
  const { lease, due } = account;
  const others = accounts.filter((other) => other.lease.id !== lease.id);
  const [methodRows, autopay, automatic] = await Promise.all([
    client.paymentMethod.findMany({
      where: { organizationId, tenantId },
      orderBy: { createdAt: 'asc' },
    }),
    client.autopaySetting.count({ where: { organizationId, tenantId, enabled: true } }),
    lateFeesFrom(organizationId, client).then(Boolean),
  ]);
  const tenant = lease.tenants.find((t) => t.tenantId === tenantId)?.tenant;
  return {
    leaseId: lease.id,
    tenantId,
    tenantName: tenant?.name ?? 'Tenant',
    propertyName: lease.unit.property.name,
    unitLabel: lease.unit.isImplicit ? '' : lease.unit.number,
    graceDays: daysOfGrace(feeTerms(lease)),
    lateFee: isOver(account) ? null : lateFeeOf(account, automatic),
    amountDue: due,
    asked: askedFor(due),
    over: isOver(account),
    alsoDueCents: others.reduce((sum, other) => sum + overdueCents(other.due, now), 0),
    settled: lastRentPaid(accounts.map(({ ledger }) => ledger)),
    next: rentAhead(accounts, now),
    receipts: buildReceipts(accounts.map(({ ledger }) => ledger)),
    methods: methodRows.map((m) => ({
      id: m.id,
      type: m.type === 'card' ? 'card' : 'ach',
      label: methodLabel(m.type, m.last4),
      last4: m.last4,
      provider: m.provider,
    })),
    hadAutopay: autopay > 0,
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

/** How long the other payments for a lease wait for one, with the provider's answer to it. */
const ONE_AT_A_TIME = { maxWait: 10_000, timeout: 60_000 };

/** `requires_action` is a bank that wants its customer to confirm, and there is no page for that. */
const POSTED_AS: Record<PaymentResult['status'], PaymentStatusName> = {
  succeeded: 'SUCCEEDED',
  pending: 'PENDING',
  failed: 'FAILED',
  requires_action: 'FAILED',
};

type Paid = { id: string; status: PaymentStatusName; duplicate: boolean };

/** Puts the provider's answer on the ledger. The same payment is there only once. */
async function postPayment(
  client: Reader,
  data: Prisma.PaymentCreateManyInput & { providerReference: string },
): Promise<Paid> {
  const { count } = await client.payment.createMany({ data, skipDuplicates: true });
  const { providerReference } = data;
  const payment = await client.payment.findUnique({ where: { providerReference } });
  if (
    payment?.leaseId !== data.leaseId ||
    toCents(payment.amount) !== toCents(String(data.amount))
  )
    throw new TenantPayError('Idempotency key already used for a different payment');
  return { id: payment.id, status: payment.status, duplicate: count === 0 };
}

/**
 * Charges the provider and posts the payment to the ledger. The Payment row carries the
 * rent amount (so it settles charges oldest-first); the card fee, when passed on, is part
 * of the provider charge only. Card payments settle immediately; bank debits stay PENDING
 * until the provider webhook flips them (see ledger/webhooks applyPaymentWebhook). Until then
 * they count as paid. A lease is paid for by one payment at a time, so that two tenants, or
 * two windows, can't both pay for the same rent. What was declined is on the ledger as FAILED.
 * Only the provider token crosses this boundary - never a card or account number.
 */
export async function payRent(
  input: {
    organizationId: string;
    tenantId: string;
    leaseId: string;
    amountCents: number;
    /**
     * What the page asked for that this comes from. Sending it once more, or from a window that was
     * left open, must not pay for the next rent instead.
     */
    asked?: string;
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
  const { organizationId, tenantId, leaseId, amountCents, method } = input;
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
  const account = await openAccount(client, lease);
  const before = checkAmount(account, input);
  const passFees = await passProcessingFees(organizationId, client);
  const feeCents = method === 'card' ? cardFeeCents(amountCents, passFees) : 0;
  const chargedCents = amountCents + feeCents;
  const answer = (
    { id: paymentId, status, duplicate }: Paid,
    savedMethodId = input.paymentMethodId ?? null,
  ): PayRentResult => ({
    paymentId,
    status: status === 'SUCCEEDED' ? status : 'PENDING',
    duplicate,
    feeCents,
    chargedCents,
    savedMethodId,
  });
  if (before) return answer(before);

  const provider = options.provider ?? (await paymentsProvider(organizationId));
  // Two submits at the same moment have the same key, and the provider takes the money once. A try
  // after a declined one has another key, or the provider would only repeat its answer.
  const idempotencyKey = serverPaymentIdempotencyKey({
    organizationId,
    tenantId,
    leaseId,
    amountCents,
    method,
    ...account.ledger,
  });
  const tenant = lease.tenants.find((t) => t.tenantId === tenantId)?.tenant;
  const customer = await provider.createCustomer({
    organizationId,
    email: tenant?.email ?? `${tenantId}@tenant.invalid`,
    name: tenant?.name ?? 'Tenant',
  });
  let taken = null as Parameters<typeof postPayment>[1] | null;
  const seen = new Set(account.ledger.charges.map(({ id }) => id));
  const pay = async (tx: Prisma.TransactionClient): Promise<Paid> => {
    await lock(tx, `pay:${leaseId}`);
    // Somebody else on this lease can have been faster, or the same tenant in another window. What
    // was charged since then, like the next rent, isn't what this one pays for.
    const { ledger } = await openAccount(tx, lease);
    const charges = ledger.charges.filter(({ id }) => seen.has(id));
    const due = buildAmountDue(charges, ledger.payments);
    const paid = checkAmount({ ledger, due }, { amountCents, method });
    if (paid) return paid;
    const { id, status } = await provider.charge({
      organizationId,
      customerId: customer.id,
      paymentMethodToken: token,
      type: method,
      money: { amountCents: chargedCents, currency: 'usd' },
      idempotencyKey,
    });
    taken = {
      organizationId,
      leaseId,
      amount: centsToDecimal(amountCents),
      status: POSTED_AS[status],
      providerReference: id || `declined:${idempotencyKey}`,
      paidAt: status === 'succeeded' ? now : null,
    };
    return postPayment(tx, taken);
  };
  let paid: Paid;
  try {
    paid = await client.$transaction(pay, ONE_AT_A_TIME);
  } catch (error) {
    // Money that was taken belongs on the ledger, also if the answer took longer than the lock.
    if (!taken) throw error;
    paid = await postPayment(client, taken);
  }
  if (paid.status === 'FAILED')
    throw new TenantPayError(
      method === 'card' ? 'The card was declined' : 'This payment could not be completed',
    );
  if (input.paymentMethodId || !input.saveMethod || paid.duplicate) return answer(paid);
  // The money is taken by now, whether the method can be saved or not.
  const saved = await savePaymentMethod(client, provider, {
    organizationId,
    tenantId,
    customerId: customer.id,
    token,
    type: method,
    last4,
  }).catch(() => null);
  return answer(paid, saved);
}

/**
 * Throws when that much can't be paid, or something else is due by now. A second submit gets the
 * payment that the first one made instead: once nothing is left, and for a bank payment also when
 * less is left than it was for. One that still fits can be a roommate's share.
 */
function checkAmount(
  { ledger, due }: Pick<Account, 'ledger' | 'due'>,
  { amountCents, method, asked }: { amountCents: number; method: PayMethodType; asked?: string },
): Paid | null {
  const [last] = ledger.payments
    .filter(({ status }) => status === 'SUCCEEDED' || status === 'PENDING')
    .sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0));
  const sentAgain =
    due.totalDueCents <= 0 ||
    (method === 'ach' && last?.status === 'PENDING' && amountCents > due.totalDueCents);
  if (sentAgain && last?.id && last.amountCents === amountCents)
    return { id: last.id, status: last.status, duplicate: true };
  if (due.totalDueCents > 0 && asked !== undefined && asked !== askedFor(due))
    throw new TenantPayError('The amount due has changed');
  validatePayAmountSafe(amountCents, due.totalDueCents);
  return null;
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

/** Switches off what a tenant had switched on, once they have read that autopay is gone. */
export async function dropAutopay(organizationId: string, tenantId: string, client: Client = db) {
  await client.autopaySetting.updateMany({
    where: { organizationId, tenantId, enabled: true },
    data: { enabled: false },
  });
}
