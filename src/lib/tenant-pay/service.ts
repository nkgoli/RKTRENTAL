import { Prisma, type PrismaClient } from '@prisma/client';
import { createHash } from 'node:crypto';
import { loadAutopay, type AutopayHome, type PlannedPayment } from '@/lib/autopay/load';
import { asPayments, daysAfter } from '@/lib/autopay/plan';
import { db } from '@/lib/db/client';
import { agreementText } from '@/lib/leases/core';
import { currentLease, homesOf, isFormerLease } from '@/lib/leases/current';
import {
  addMonths,
  chargeData,
  computeBalance,
  dueBy,
  ensureRentCharges,
  feeTerms,
  homeLeases,
  lateFeeKey,
  leaseTerms,
  lock,
  lockLedger,
  missingRent,
  monthKey,
  monthStart,
  onItsWay,
  ONE_AT_A_TIME,
  owedCharges,
  planRentCharges,
  rentSchedule,
  settledCents,
  startOfUtcDay,
  toCents,
  toLedgerCharge,
  toLedgerPayment,
} from '@/lib/ledger';
import { lateFeesFrom } from '@/lib/ledger/automatic-fees';
import { daysOfGrace, feeAhead, monthOf } from '@/lib/ledger/late-fees';
import { RENT_DUE_DAYS } from '@/lib/notifications/kinds';
import { cardFeeCents } from '@/lib/payments/card-fee';
import { isFailure, type Failure } from '@/lib/payments/failures';
import {
  offerOf,
  savedMethods,
  unconfirmedMethods,
  type MethodOffer,
  type SavedMethod,
  type UnconfirmedMethod,
} from '@/lib/payments/methods';
import { askFor, toAskFor } from '@/lib/payments/online';
import { providerOf, works } from '@/lib/payments/provider';
import { cardFees } from '@/lib/payments/settings';
import type { PaymentsProvider } from '@/lib/providers/types';
import {
  buildAmountDue,
  buildReceipts,
  lastRentPaid,
  validatePayAmount,
  type AmountDue,
  type DueLine,
  type PayMethodType,
  type Receipt,
} from './core';

type Client = PrismaClient;
type Reader = Client | Prisma.TransactionClient;

/** Why a payment wasn't made. */
export type PayProblem =
  | 'lease'
  | 'method'
  /** Nobody takes payments for this landlord. */
  | 'unavailable'
  /** Something else is due by now than their page said. */
  | 'changed'
  | 'nothing-due'
  | 'amount'
  /** The bank said no. */
  | 'failed';
export class TenantPayError extends Error {
  constructor(
    message: string,
    readonly problem: PayProblem,
    /** What the bank said. */
    readonly failure: Failure | null = null,
  ) {
    super(message);
  }
}

/**
 * The same for the same payment on the same ledger. Two submits at the same moment make one payment of
 * it, and a try after one that failed is another.
 */
export function serverPaymentIdempotencyKey(input: {
  organizationId: string;
  tenantId: string;
  leaseId: string;
  amountCents: number;
  paymentMethodId: string;
  charges: Array<{ id?: string; amountCents: number; dueDate: Date; description?: string | null }>;
  payments: Array<{ id?: string; amountCents: number; status: string; providerReference?: string | null }>;
}): string {
  const snapshot = JSON.stringify({
    organizationId: input.organizationId,
    tenantId: input.tenantId,
    leaseId: input.leaseId,
    amountCents: input.amountCents,
    paymentMethodId: input.paymentMethodId,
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

export type TenantPayView = {
  leaseId: string;
  tenantId: string;
  tenantName: string;
  propertyName: string;
  unitLabel: string;
  graceDays: number;
  /** What the first rent that is asked for costs more after a day; null once that is added. */
  lateFee: { chargeId?: string; cents: number; after: Date; automatic: boolean } | null;
  /** What is asked for: not what is on its way, what autopay is going to pay, or what can wait. */
  amountDue: AmountDue;
  /** What can wait, by the day it is due. What autopay is going to pay of it is left out. */
  later: { dueDate: Date; cents: number }[];
  /** What they can pay by hand: also what autopay would, and what can wait. */
  open: AmountDue;
  autopay: {
    /** The homes they rent, each with its autopay. */
    homes: AutopayHome[];
    /** What it pays next: their own payment first, then what roommates pay of the same rent. */
    next: PlannedPayment[];
    /** That is for rent that is open by now, so it is left out of what is asked for. */
    covers: boolean;
    /** It couldn't get rent that is asked for. */
    failed: boolean;
  };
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
  /** Bank accounts that they still have to confirm before they can pay with them. */
  unconfirmed: UnconfirmedMethod[];
  /** What a credit card costs on top, in hundredths of a percent (`payments/card-fee.ts`). */
  feeRate: number;
  /** What they can pay with in the app, and whether it is only a test. Null while they can't. */
  online: (MethodOffer & { test: boolean }) | null;
};

const withHome = {
  unit: { include: { property: true, leases: homeLeases } },
  tenants: { include: { tenant: true }, orderBy: { isPrimary: 'desc' } },
} satisfies Prisma.LeaseInclude;

/**
 * The tenant's own leases: two active ones once a lease has been renewed, and the ones they left. One
 * that was renewed without them is over for them, although it stays active for the others.
 */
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
  const homes = homesOf(leases, now);
  return leases
    .filter((lease) => lease.status === 'ACTIVE' || isFormerLease(lease, now))
    .map((lease) => ({
      ...lease,
      over: lease.status !== 'ACTIVE' || !homes.has(lease.unitId),
    }));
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

async function openAccount<T extends Omit<TenantLease, 'over'>>(client: Reader, lease: T) {
  const { charges, payments } = await loadLedger(client, lease.organizationId, lease.id);
  const terms = leaseTerms(lease);
  const ledger = { charges: owedCharges(terms, charges, payments), payments };
  return { lease, ledger, due: buildAmountDue(ledger.charges, ledger.payments, terms) };
}
type Account = Awaited<ReturnType<typeof openAccount<TenantLease>>>;

const isOver = ({ lease }: Pick<Account, 'lease'>) => lease.over;

/**
 * The first rent the ledger has yet to add, this month's when the lease begins later in it. None for
 * after the day on which the tenant wants to leave.
 */
function nextRent({ lease, ledger }: Pick<Account, 'lease' | 'ledger'>, now: Date) {
  const terms = rentSchedule(lease);
  const month = monthKey(now);
  return [month, addMonths(month, 1)]
    .flatMap((key) => planRentCharges(terms, ledger.charges, ledger.payments, monthStart(key)))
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
  // Somebody else can be adding it right now, like the hourly round or another page.
  await client.$transaction(async (tx) => {
    await lockLedger(tx, organizationId, lease.id);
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
        .flatMap(({ amountCents, ...rent }) => {
          const left = amountCents - ahead;
          ahead = Math.max(0, -left);
          return left > 0 ? [{ dueDate: dueBy(rent), amountCents: left }] : [];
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
  return (
    fee && { chargeId: rent.charge.id, ...fee, automatic: automatic && !lease.lateFeesOff }
  );
}

const sameDay =
  (day: Date) =>
  ({ dueDate }: { dueDate: Date }) =>
    dueDate.getTime() === day.getTime();

/**
 * What is due apart from what can wait. The ledger has a month's rent since the first, whatever day it is
 * due on. While something else is due, it is asked for in the days in which rent is announced, and only
 * from its own day on when there is rent from before. What money is on its way for stays with it.
 */
function inTime(due: AmountDue, now: Date): { asks: AmountDue; later: DueLine[] } {
  const today = startOfUtcDay(now);
  const open = due.lines.filter(({ leftCents }) => leftCents > 0);
  const rentIsDue = open.some(({ kind, dueDate }) => kind === 'RENT' && dueDate <= today);
  const until = rentIsDue ? today : daysAfter(today, RENT_DUE_DAYS);
  // When nothing is due by then, what comes next is what they are asked for.
  if (!due.dueDate || due.dueDate > until) return { asks: due, later: [] };
  const later = open.filter(
    ({ dueDate, leftCents, outstandingCents }) => dueDate > until && leftCents === outstandingCents,
  );
  const asks = {
    ...due,
    lines: due.lines.filter((line) => !later.includes(line)),
    totalDueCents: later.reduce((cents, line) => cents - line.leftCents, due.totalDueCents),
  };
  return { asks, later };
}

/**
 * An account without what autopay is going to pay: that is not asked for, just like what is on its way.
 * Only rent that is asked for by now can be part of it.
 */
function withAutopay(account: Account, planned: PlannedPayment[], now: Date) {
  const { lease, ledger, due } = account;
  const asked = inTime(due, now);
  const covered = planned.filter(
    ({ leaseId, dueDate }) =>
      leaseId === lease.id &&
      asked.asks.lines.filter(sameDay(dueDate)).some(({ kind }) => kind === 'RENT'),
  );
  if (!covered.length) return { ...account, ...asked, covered };
  const payments = [...ledger.payments, ...asPayments(covered)];
  const { pendingCents } = due;
  const left = { ...buildAmountDue(ledger.charges, payments, leaseTerms(lease)), pendingCents };
  return { ...account, ...inTime(left, now), ledger: { ...ledger, payments }, covered };
}

/** What can wait, by the day it can be paid by, less what is going to be paid of it. */
function byDay(later: DueLine[], planned: PlannedPayment[]): TenantPayView['later'] {
  const days = [...Map.groupBy(later, (line) => dueBy(line).getTime())];
  return days
    .sort(([a], [b]) => a - b)
    .flatMap(([at, lines]) => {
      const rents = lines.filter(({ kind }) => kind === 'RENT');
      const open = lines.reduce((sum, line) => sum + line.leftCents, 0);
      const paid = planned
        .filter(({ dueDate }) => rents.some(sameDay(dueDate)))
        .reduce((sum, { cents }) => sum + cents, 0);
      return open > paid ? [{ dueDate: new Date(at), cents: open - paid }] : [];
    });
}

/** What should have been paid by now, less what is on its way. */
const overdueCents = (due: AmountDue, now: Date): number =>
  due.lines.reduce((sum, line) => (dueBy(line) <= now ? sum + line.leftCents : sum), 0);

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
  const homes = await loadAutopay(organizationId, tenantId, now, { client });
  const planned = homes.flatMap((home) => home.planned);
  const asked = accounts.map((account) => withAutopay(account, planned, now));
  // What has been owed longest comes first, so a balance from before a renewal is still payable.
  // What is left of a lease that is over comes last: it never stands in the way of the rent.
  const firstOf = (dayOf: (account: (typeof asked)[number]) => Date | null) =>
    asked
      .filter(dayOf)
      .sort(
        (a, b) =>
          Number(isOver(a)) - Number(isOver(b)) || dayOf(a)!.getTime() - dayOf(b)!.getTime(),
      )[0];
  const account =
    firstOf(({ asks }) => asks.dueDate) ??
    firstOf(({ due }) => due.dueDate) ??
    asked.find(({ lease }) => lease.id === current?.id) ??
    asked.find(({ due }) => due.pendingCents > 0) ??
    asked.at(-1)!;
  const { lease, due, asks, later, covered } = account;
  const others = asked.filter((other) => other.lease.id !== lease.id);
  const provider = await providerOf(organizationId, { client });
  const [methods, unconfirmed, automatic, rateIn] = await Promise.all([
    savedMethods({ organizationId, tenantId }, provider, client),
    unconfirmedMethods({ organizationId, tenantId }, provider, client),
    lateFeesFrom(organizationId, client).then(Boolean),
    cardFees(organizationId, client),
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
    amountDue: asks,
    later: byDay(
      later,
      planned.filter(({ leaseId }) => leaseId === lease.id),
    ),
    open: due,
    asked: askedFor(due),
    over: isOver(account),
    alsoDueCents: others.reduce((sum, other) => sum + overdueCents(other.asks, now), 0),
    settled: lastRentPaid(accounts.map(({ ledger }) => ledger)),
    next: rentAhead(accounts, now),
    receipts: buildReceipts(accounts.map(({ ledger }) => ledger)),
    methods,
    unconfirmed,
    autopay: {
      homes,
      next: covered.length
        ? covered
        : planned.filter(({ dueDate }) => dueDate.getTime() === planned[0].dueDate.getTime()),
      covers: covered.length > 0,
      failed: asks.lines.some(
        ({ kind, leftCents, dueDate }) =>
          kind === 'RENT' &&
          leftCents > 0 &&
          homes.some(
            ({ on, leaseIds }) =>
              leaseIds.includes(lease.id) &&
              on?.failed.some((day) => day.getTime() === dueDate.getTime()),
          ),
      ),
    },
    feeRate: rateIn(lease.unit.property.state),
    online: provider && !lease.onlineOff ? { ...offerOf(provider), test: provider.test } : null,
  };
}

export type PayRentResult = {
  paymentId: string;
  status: 'SUCCEEDED' | 'PENDING';
  /** False while nobody knows what became of it. It is on its way then, and asked about again. */
  answered: boolean;
  duplicate: boolean;
  feeCents: number;
  chargedCents: number;
};

type Found = { id: string; duplicate: boolean };

/**
 * Pays rent with something that the tenant has saved. The payment is on the ledger, as on its way, before
 * the provider is asked for the money (`payments/online.ts`): that is what keeps two tenants, or two
 * windows, from paying for the same rent. Its amount is the rent, so it settles charges oldest-first; the
 * card fee, when passed on, comes on top of it. A card pays at once. Money from a bank stays on its way
 * until the provider says that it arrived, and counts as paid until then. What was declined is on the
 * ledger as failed.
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
    paymentMethodId: string;
  },
  { client = db, provider: given, now = new Date() }: PayOptions = {},
): Promise<PayRentResult> {
  const { organizationId, tenantId, leaseId, amountCents, asked, paymentMethodId } = input;
  // What is left of a lease that is over can still be paid.
  const lease = await findTenantLeaseById(client, organizationId, tenantId, leaseId, {
    not: 'DRAFT',
  });
  if (!lease) throw new TenantPayError('Lease not found', 'lease');
  const provider = await providerOf(organizationId, { client, provider: given });
  if (!provider || lease.onlineOff)
    throw new TenantPayError('Online payments are off', 'unavailable');
  const method = await client.paymentMethod.findFirst({
    where: { id: paymentMethodId, organizationId, tenantId },
  });
  if (!method || !works(method, provider))
    throw new TenantPayError('Payment method not found', 'method');
  const type = method.type === 'card' ? 'card' : 'ach';
  await ensureRentCharges(organizationId, now, client);
  // The Pay page has already added the next rent if it can be paid. Adding it here would let the
  // second of two submits pay for it.
  const account = await openAccount(client, lease);
  let found = checkAmount(account, { amountCents, type, asked });
  const rateIn = await cardFees(organizationId, client);
  const key = serverPaymentIdempotencyKey({
    organizationId,
    tenantId,
    leaseId,
    amountCents,
    paymentMethodId,
    ...account.ledger,
  });
  const seen = new Set(account.ledger.charges.map(({ id }) => id));
  const write = async (tx: Prisma.TransactionClient): Promise<Found> => {
    await lock(tx, `pay:${leaseId}`);
    const same = await tx.payment.findUnique({
      where: { requestKey: key },
      select: { id: true },
    });
    if (same) return { ...same, duplicate: true };
    // Somebody else on this lease can have been faster, or the same tenant in another window. What
    // was charged since then, like the next rent, isn't what this one pays for.
    const { ledger } = await openAccount(tx, lease);
    const charges = ledger.charges.filter(({ id }) => seen.has(id));
    const due = buildAmountDue(charges, ledger.payments);
    const paid = checkAmount({ ledger, due }, { amountCents, type });
    if (paid) return paid;
    const feeCents = cardFeeCents(method, amountCents, rateIn(lease.unit.property.state));
    const { id } = await tx.payment.create({
      data: toAskFor({
        organizationId,
        leaseId,
        paymentMethodId,
        amountCents,
        feeCents,
        key,
        now,
      }),
    });
    return { id, duplicate: false };
  };
  for (;;) {
    const { id, duplicate } = found ?? (await client.$transaction(write, ONE_AT_A_TIME));
    const payment = await askFor(client, id, { provider: given, now }).catch((error) => {
      console.error('A payment has no answer yet', error);
      return client.payment.findUniqueOrThrow({ where: { id } });
    });
    if (payment.status === 'FAILED') {
      // Somebody they live with was paying the same rent, and couldn't: now it is up to this one.
      found = null;
      if (duplicate && payment.paymentMethodId !== paymentMethodId) continue;
      throw new TenantPayError(
        type === 'card' ? 'The card was declined' : 'This payment could not be completed',
        'failed',
        isFailure(payment.failure) ? payment.failure : null,
      );
    }
    const feeCents = toCents(payment.cardFee);
    return {
      paymentId: id,
      status: payment.status === 'SUCCEEDED' ? payment.status : 'PENDING',
      answered: payment.status !== 'PENDING' || payment.providerReference !== null,
      duplicate,
      feeCents,
      chargedCents: toCents(payment.amount) + feeCents,
    };
  }
}
type PayOptions = { client?: Client; provider?: PaymentsProvider; now?: Date };

/**
 * Throws when that much can't be paid, or something else is due by now. A second submit gets the
 * payment that the first one made instead: once nothing is left, and for a bank payment also when
 * less is left than it was for. One that still fits can be a roommate's share.
 */
function checkAmount(
  { ledger, due }: Pick<Account, 'ledger' | 'due'>,
  { amountCents, type, asked }: { amountCents: number; type: PayMethodType; asked?: string },
): Found | null {
  const [last] = ledger.payments
    .filter(({ status }) => status === 'SUCCEEDED' || status === 'PENDING')
    .sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0));
  const sentAgain =
    due.totalDueCents <= 0 ||
    (type === 'ach' && last?.status === 'PENDING' && amountCents > due.totalDueCents);
  if (sentAgain && last?.id && last.amountCents === amountCents)
    return { id: last.id, duplicate: true };
  if (due.totalDueCents > 0 && asked !== undefined && asked !== askedFor(due))
    throw new TenantPayError('The amount due has changed', 'changed');
  try {
    validatePayAmount(amountCents, due.totalDueCents);
  } catch (error) {
    throw new TenantPayError(
      error instanceof Error ? error.message : 'Invalid amount',
      amountCents > 0 && due.totalDueCents <= 0 ? 'nothing-due' : 'amount',
    );
  }
  return null;
}
