/**
 * Pure rent-ledger rules. Everything here works on integer cents and UTC dates, never touches the
 * database and never reads the clock, so every result is reproducible from its inputs.
 *
 * Conventions:
 * - Rent is due on the lease's selected day (1–28) for each billing cycle it covers. A lease that goes
 *   on after its end date covers every month until they move out or the next lease on its home starts.
 * - A charge is identified by a deterministic key (`rent:<lease>:<YYYY-MM>`, `late-fee:<lease>:<YYYY-MM>`)
 *   stored in Charge.description, so planning is idempotent.
 * - Only SUCCEEDED payments settle charges. PENDING payments are tracked separately; FAILED and
 *   REFUNDED payments never count.
 * - Payments settle the oldest charge first (rent before late fee within the same due date).
 */

import { goesOn, lastDay, type LeaseTermName } from '@/lib/leases/current';

export type Cents = number;
export type ChargeKindName = 'RENT' | 'LATE_FEE' | 'DEPOSIT' | 'OTHER';
export type PaymentStatusName = 'PENDING' | 'SUCCEEDED' | 'FAILED' | 'REFUNDED';
/** How money that a manager got outside the app was paid. */
export type PaidWithName = 'CHECK' | 'CASH' | 'ZELLE' | 'MONEY_ORDER' | 'BANK_TRANSFER' | 'OTHER';

export type LeaseTerms = {
  id: string;
  startDate: Date;
  endDate: Date;
  monthlyRentCents: Cents;
  lateFeeCents: Cents;
  graceDays: number;
  rentDueDay?: number;
  status: 'DRAFT' | 'ACTIVE' | 'ENDED' | 'TERMINATED';
  moveOutDate?: Date | null;
  /** What happens at the end date. */
  term: LeaseTermName;
  /** The first day that rent is charged for after the end date, when that isn't the next day. */
  monthlyFrom?: Date | null;
};

/** What rent is planned from. The next lease on the home takes over with its first day. */
export type RentSchedule = LeaseTerms & { nextStart: Date | null };

export type LedgerCharge = {
  id?: string;
  leaseId: string;
  kind: ChargeKindName;
  amountCents: Cents;
  dueDate: Date;
  description?: string | null;
  /** What `owedCharges` took off a deposit because it was given back. */
  returnedCents?: Cents;
};

export type LedgerPayment = {
  id?: string;
  leaseId: string;
  amountCents: Cents;
  status: PaymentStatusName;
  paidAt?: Date | null;
  /** When it was given back. Older refunds don't say. */
  refundedAt?: Date | null;
  createdAt?: Date;
  providerReference?: string | null;
  paidWith?: PaidWithName | null;
  /** Of a check or a money order. */
  checkNumber?: string | null;
  /** For managers: a tenant never sees it. */
  note?: string | null;
};

export type NewCharge = {
  leaseId: string;
  kind: 'RENT' | 'LATE_FEE';
  amountCents: Cents;
  dueDate: Date;
  description: string;
};

// ---------------------------------------------------------------------------------------- money

/** Parses a decimal string, number or Prisma Decimal (2 places) into integer cents without float drift. */
export function toCents(value: { toString(): string } | string | number): Cents {
  const text = typeof value === 'number' ? value.toFixed(2) : value.toString().trim();
  const match = /^(-?)(\d+)(?:\.(\d*))?$/.exec(text);
  if (!match) throw new Error(`Invalid money amount: ${text}`);
  const fraction = (match[3] ?? '').padEnd(3, '0');
  let cents = Number(match[2]) * 100 + Number(fraction.slice(0, 2));
  if (Number(fraction[2]) >= 5) cents += 1;
  return match[1] ? -cents : cents;
}

/** Cents → decimal string with exactly two places, suitable for Prisma Decimal columns. */
export function centsToDecimal(cents: Cents): string {
  assertCents(cents, true);
  const abs = Math.abs(cents);
  return `${cents < 0 ? '-' : ''}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

export function formatUsd(cents: Cents): string {
  const abs = Math.abs(cents);
  const dollars = Math.floor(abs / 100).toLocaleString('en-US');
  const rest = abs % 100 === 0 ? '' : `.${String(abs % 100).padStart(2, '0')}`;
  return `${cents < 0 ? '-' : ''}$${dollars}${rest}`;
}

/** How much of an amount is paid, in whole percent: 100 only once nothing is left. */
export function percentPaid(paidCents: Cents, dueCents: Cents): number {
  if (dueCents <= 0) return 0;
  if (paidCents >= dueCents) return 100;
  return Math.min(99, Math.round((paidCents / dueCents) * 100));
}

export function assertCents(value: number, allowNegative = false): void {
  if (!Number.isSafeInteger(value) || (!allowNegative && value < 0))
    throw new Error('Amount must be a whole number of cents');
}

// ---------------------------------------------------------------------------------------- dates

export function monthKey(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function monthStart(key: string): Date {
  const match = /^(\d{4})-(\d{2})$/.exec(key);
  if (!match || Number(match[2]) < 1 || Number(match[2]) > 12) throw new Error('Invalid month');
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 1));
}

export function rentDueDate(key: string, dueDay = 1): Date {
  if (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 28)
    throw new Error('Rent due day must be between 1 and 28');
  const first = monthStart(key);
  return new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), dueDay));
}

export function addMonths(key: string, count: number): string {
  const start = monthStart(key);
  return monthKey(new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + count, 1)));
}

export function startOfUtcDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

const DAY_MS = 86_400_000;

/** Last day on which rent can be paid without a late fee. */
export function graceEnd(dueDate: Date, graceDays: number): Date {
  return new Date(startOfUtcDay(dueDate).getTime() + Math.max(0, graceDays) * DAY_MS);
}

/** A charge is past its grace period once the whole grace day has elapsed. */
export function isPastGrace(dueDate: Date, graceDays: number, asOf: Date): boolean {
  return startOfUtcDay(asOf).getTime() > graceEnd(dueDate, graceDays).getTime();
}

/** Rent is overdue once its grace period is over, a late fee at once, anything else a day later. */
export function isOverdue(
  charge: Pick<LedgerCharge, 'kind' | 'dueDate'>,
  graceDays: number,
  asOf: Date,
): boolean {
  if (charge.kind === 'LATE_FEE') return startOfUtcDay(charge.dueDate) <= startOfUtcDay(asOf);
  return isPastGrace(charge.dueDate, charge.kind === 'RENT' ? graceDays : 0, asOf);
}

// ---------------------------------------------------------------------------------------- keys

export const rentKey = (leaseId: string, month: string) => `rent:${leaseId}:${month}`;
export const lateFeeKey = (leaseId: string, month: string) => `late-fee:${leaseId}:${month}`;
export const manualPaymentRef = (key: string) => `manual:${key}`;
export const refundRef = (paymentId: string, key: string) => `refund:${paymentId}:${key}`;

// ---------------------------------------------------------------------------------------- charges

/** The month a lease first appears in the ledger: its first payment's month or the current month. */
function firstLedgerMonth(
  lease: LeaseTerms,
  payments: LedgerPayment[],
  asOfMonth: string,
  monthsBack: number,
): string {
  const earliest = payments
    .filter((p) => p.leaseId === lease.id && (p.paidAt ?? p.createdAt))
    .map((p) => monthKey((p.paidAt ?? p.createdAt) as Date))
    .sort()[0];
  const floor = addMonths(asOfMonth, -monthsBack);
  const wanted = earliest && earliest < asOfMonth ? earliest : asOfMonth;
  const start = [wanted, floor, monthKey(lease.startDate)].sort().at(-1) as string;
  return start;
}

/** Whether rent comes due on a lease on that day. */
export function rentRunsOn(lease: RentSchedule, day: Date): boolean {
  if (day < startOfUtcDay(lease.startDate)) return false;
  if (day <= startOfUtcDay(lease.endDate)) return true;
  const { monthlyFrom, nextStart, moveOutDate } = lease;
  return (
    goesOn(lease) &&
    (!monthlyFrom || day >= monthlyFrom) &&
    (!nextStart || day < nextStart) &&
    (!moveOutDate || day <= moveOutDate)
  );
}

/**
 * Monthly rent charges that should exist for a lease up to asOf but do not yet. Calling it again
 * with the created charges included returns an empty list.
 */
export function planRentCharges(
  lease: RentSchedule,
  existing: LedgerCharge[],
  payments: LedgerPayment[],
  asOf: Date,
  monthsBack = 12,
): NewCharge[] {
  if (lease.status !== 'ACTIVE' || lease.monthlyRentCents <= 0) return [];
  assertCents(lease.monthlyRentCents);
  const asOfMonth = monthKey(asOf);
  const have = new Set(existing.map((c) => c.description));
  const out: NewCharge[] = [];
  for (
    let month = firstLedgerMonth(lease, payments, asOfMonth, monthsBack);
    month <= asOfMonth;
    month = addMonths(month, 1)
  ) {
    const dueDate = rentDueDate(month, lease.rentDueDay);
    if (!rentRunsOn(lease, dueDate)) continue;
    const description = rentKey(lease.id, month);
    if (have.has(description)) continue;
    out.push({
      leaseId: lease.id,
      kind: 'RENT',
      amountCents: lease.monthlyRentCents,
      dueDate,
      description,
    });
  }
  return out;
}

/** Longer than any lease runs. */
const EVERY_MONTH = 1200;

/**
 * What a payment made on that day does to where a running lease's ledger starts, which is the month
 * of its first payment: the rent it adds, and whether it is too early for that. Rent only goes so far
 * back, and money from before then would find no rent to pay, and be credit.
 */
export function ledgerReach(
  lease: RentSchedule,
  existing: LedgerCharge[],
  payments: LedgerPayment[],
  paidAt: Date,
  asOf: Date,
): { added: NewCharge[]; tooEarly: boolean; from: string | null } {
  const paid: LedgerPayment = { leaseId: lease.id, amountCents: 0, status: 'SUCCEEDED', paidAt };
  const plan = (all: LedgerPayment[], monthsBack?: number) =>
    planRentCharges(lease, existing, all, asOf, monthsBack);
  const missing = (all: LedgerPayment[]) => plan(all, EVERY_MONTH).length - plan(all).length;
  const anyway = new Set(plan(payments).map(({ description }) => description));
  const planned = plan([...payments, paid]);
  const months = [...existing.filter(({ kind }) => kind === 'RENT'), ...planned].map(
    ({ dueDate }) => monthKey(dueDate),
  );
  return {
    added: planned.filter(({ description }) => !anyway.has(description)),
    tooEarly: missing([...payments, paid]) > missing(payments),
    from: months.sort()[0] ?? null,
  };
}

// ---------------------------------------------------------------------------------------- balances

/** A deposit can go back this many days before the last day, or before the move-out is recorded. */
const DEPOSIT_BACK_DAYS = 30;

/**
 * The charges a lease still answers for: all of them while it runs. Once it is over, a balance on it
 * is a debt someone is asked to pay, so what nobody owes is left out:
 * - everything, if it was over before it began or on the day it did;
 * - rent for after its last day, which may already have been charged. One that went on from month to
 *   month until the next lease has no such rent: that lease has been charged for it;
 * - the part of its deposit that was given back. A refund leaves its charge unpaid, and money given
 *   back at the end is the deposit. What went back while the lease ran was a payment, like one that
 *   was made twice, and the deposit is still there.
 */
export function owedCharges<
  T extends Pick<LedgerCharge, 'kind' | 'dueDate' | 'amountCents'>,
>(
  lease: Pick<LeaseTerms, 'status' | 'startDate' | 'endDate' | 'moveOutDate' | 'term'>,
  charges: T[],
  payments: Pick<LedgerPayment, 'status' | 'amountCents' | 'refundedAt'>[],
): (T & Pick<LedgerCharge, 'returnedCents'>)[] {
  if (lease.status !== 'ENDED' && lease.status !== 'TERMINATED') return charges;
  const last = startOfUtcDay(lastDay(lease));
  if (last <= startOfUtcDay(lease.startDate)) return [];
  const since = last.getTime() - DEPOSIT_BACK_DAYS * DAY_MS;
  // Nobody is asked for money because an old refund doesn't say when it was.
  let givenBack = payments
    .filter((p) => p.status === 'REFUNDED' && (p.refundedAt?.getTime() ?? since) >= since)
    .reduce((sum, p) => sum + p.amountCents, 0);
  const taken = goesOn(lease) && !lease.moveOutDate;
  return charges
    .filter((charge) => charge.kind !== 'RENT' || taken || startOfUtcDay(charge.dueDate) <= last)
    .map((charge) => {
      const returnedCents =
        charge.kind === 'DEPOSIT' ? Math.min(givenBack, charge.amountCents) : 0;
      givenBack -= returnedCents;
      return returnedCents
        ? { ...charge, amountCents: charge.amountCents - returnedCents, returnedCents }
        : charge;
    });
}

/** What is owed on a lease by now. */
export const owedCents = (
  lease: Parameters<typeof owedCharges>[0],
  charges: LedgerCharge[],
  payments: LedgerPayment[],
  asOf: Date,
): Cents => computeBalance(owedCharges(lease, charges, payments), payments, asOf).outstandingCents;

/** Whether money can still come in on a lease: while it runs, and afterwards while it is owed. */
export const takesPayment = (status: LeaseTerms['status'], balanceCents: Cents) =>
  status === 'ACTIVE' || (status !== 'DRAFT' && balanceCents > 0);

export type ChargeAllocation = {
  charge: LedgerCharge;
  paidCents: Cents;
  outstandingCents: Cents;
};

export type LeaseBalance = {
  chargedCents: Cents;
  paidCents: Cents;
  outstandingCents: Cents;
  /** Payments received beyond all charges; applied to the next charge that appears. */
  creditCents: Cents;
  pendingCents: Cents;
  allocations: ChargeAllocation[];
};

const kindOrder: Record<ChargeKindName, number> = { RENT: 0, DEPOSIT: 1, LATE_FEE: 2, OTHER: 3 };

export function settledCents(payments: LedgerPayment[]): Cents {
  return payments.reduce((sum, p) => (p.status === 'SUCCEEDED' ? sum + p.amountCents : sum), 0);
}

/** Applies settled payments to charges oldest-first and returns what each charge still owes. */
export function computeBalance(
  charges: LedgerCharge[],
  payments: LedgerPayment[],
  asOf?: Date,
): LeaseBalance {
  const due = charges
    .filter((c) => !asOf || c.dueDate.getTime() <= asOf.getTime())
    .slice()
    .sort(
      (a, b) =>
        a.dueDate.getTime() - b.dueDate.getTime() ||
        kindOrder[a.kind] - kindOrder[b.kind] ||
        (a.description ?? '').localeCompare(b.description ?? ''),
    );
  const total = settledCents(payments);
  let remaining = total;
  const allocations = due.map((charge) => {
    assertCents(charge.amountCents);
    const paid = Math.min(remaining, charge.amountCents);
    remaining -= paid;
    return { charge, paidCents: paid, outstandingCents: charge.amountCents - paid };
  });
  const chargedCents = due.reduce((sum, c) => sum + c.amountCents, 0);
  const paidCents = total - remaining;
  return {
    chargedCents,
    paidCents,
    outstandingCents: chargedCents - paidCents,
    creditCents: remaining,
    pendingCents: payments.reduce((s, p) => (p.status === 'PENDING' ? s + p.amountCents : s), 0),
    allocations,
  };
}

// ---------------------------------------------------------------------------------------- late fees

export type LateFeeDecision =
  | { eligible: true; fee: NewCharge }
  | {
      eligible: false;
      reason: 'no-fee' | 'no-rent-charge' | 'paid' | 'in-grace' | 'already-applied';
    };

/**
 * Whether a late fee may be added for the given month. The fee is the lease's flat late fee, charged
 * at most once per rent month, only when rent for that month is still unpaid after the grace period.
 */
export function assessLateFee(
  lease: LeaseTerms,
  month: string,
  charges: LedgerCharge[],
  payments: LedgerPayment[],
  asOf: Date,
): LateFeeDecision {
  if (lease.lateFeeCents <= 0) return { eligible: false, reason: 'no-fee' };
  const rentDesc = rentKey(lease.id, month);
  const feeDesc = lateFeeKey(lease.id, month);
  const rent = charges.find((c) => c.description === rentDesc);
  if (!rent) return { eligible: false, reason: 'no-rent-charge' };
  if (charges.some((c) => c.description === feeDesc))
    return { eligible: false, reason: 'already-applied' };
  if (!isPastGrace(rent.dueDate, lease.graceDays, asOf))
    return { eligible: false, reason: 'in-grace' };
  const allocation = computeBalance(charges, payments, asOf).allocations.find(
    (a) => a.charge.description === rentDesc,
  );
  if (!allocation || allocation.outstandingCents <= 0) return { eligible: false, reason: 'paid' };
  return {
    eligible: true,
    fee: {
      leaseId: lease.id,
      kind: 'LATE_FEE',
      amountCents: lease.lateFeeCents,
      dueDate: startOfUtcDay(asOf),
      description: feeDesc,
    },
  };
}

/** Late fees for every rent month that is past grace and unpaid (used by the batch job). */
export function planLateFees(
  lease: LeaseTerms,
  charges: LedgerCharge[],
  payments: LedgerPayment[],
  asOf: Date,
): NewCharge[] {
  const months = charges
    .filter((c) => c.kind === 'RENT' && c.description?.startsWith(`rent:${lease.id}:`))
    .map((c) => (c.description as string).slice(-7));
  const out: NewCharge[] = [];
  for (const month of months) {
    const decision = assessLateFee(lease, month, charges, payments, asOf);
    if (decision.eligible) out.push(decision.fee);
  }
  return out;
}

// ---------------------------------------------------------------------------------------- rent roll

/** What makes a lease late, and by how much: rent past its grace period and late fees, unpaid. */
export const lateRentCents = (
  allocations: ChargeAllocation[],
  graceDays: number,
  asOf: Date,
): Cents =>
  allocations.reduce(
    (sum, { charge, outstandingCents }) =>
      (charge.kind === 'RENT' || charge.kind === 'LATE_FEE') && isOverdue(charge, graceDays, asOf)
        ? sum + outstandingCents
        : sum,
    0,
  );

export type RentStatus = 'PAID' | 'PENDING' | 'LATE';

/** A month's rent. In the month a lease starts, that can be the days before the first due day. */
export const monthRent = (leaseId: string, month: string, charges: LedgerCharge[]) =>
  charges.filter(
    ({ description }) =>
      description === rentKey(leaseId, month) ||
      description?.startsWith(`prorated:${leaseId}:${month}-`),
  );

/**
 * Status of one month's rent for a lease, as shown on the rent roll. Payments go to the oldest rent
 * first, so while an earlier month is late this one is too.
 */
export function rentStatus(input: {
  lease: LeaseTerms;
  month: string;
  charges: LedgerCharge[];
  payments: LedgerPayment[];
  asOf: Date;
}): { status: RentStatus; outstandingCents: Cents } {
  const { lease, month, charges, payments, asOf } = input;
  const rent = monthRent(lease.id, month, charges);
  const balance = computeBalance(charges, payments);
  const open = balance.allocations.filter((a) => a.outstandingCents > 0);
  const outstandingCents = open
    .filter((a) => rent.includes(a.charge))
    .reduce((sum, a) => sum + a.outstandingCents, 0);
  if (rent.length && !outstandingCents) return { status: 'PAID', outstandingCents };
  // Pending payments cover what is left (e.g. an ACH debit in flight): wait for the provider.
  if (balance.pendingCents >= balance.outstandingCents && balance.pendingCents > 0)
    return { status: 'PENDING', outstandingCents };
  const late =
    monthStart(month) <= asOf &&
    open.some(
      ({ charge }) =>
        charge.kind === 'RENT' &&
        charge.dueDate < monthStart(addMonths(month, 1)) &&
        isPastGrace(charge.dueDate, lease.graceDays, asOf),
    );
  return { status: late ? 'LATE' : 'PENDING', outstandingCents };
}

// ---------------------------------------------------------------------------------------- refunds

export type RefundPlan =
  | { kind: 'noop'; reason: 'already-refunded' }
  | { kind: 'full'; paymentId: string; refundCents: Cents }
  | {
      kind: 'partial';
      paymentId: string;
      refundCents: Cents;
      remainingCents: Cents;
      refundReference: string;
    };

/**
 * Plans a refund so total money stays auditable: a full refund flips the payment to REFUNDED; a
 * partial refund shrinks the original SUCCEEDED row and records the refunded amount as its own
 * REFUNDED row, so SUCCEEDED + REFUNDED always sums to what was originally received.
 * Payment.amount must stay positive, so refunds are never stored as negative rows.
 */
export function planRefund(
  payment: { id: string; amountCents: Cents; status: PaymentStatusName },
  amountCents: Cents | undefined,
  idempotencyKey: string,
): RefundPlan {
  if (payment.status === 'REFUNDED') return { kind: 'noop', reason: 'already-refunded' };
  if (payment.status !== 'SUCCEEDED') throw new Error('Only a settled payment can be refunded');
  const refund = amountCents ?? payment.amountCents;
  assertCents(refund);
  if (refund <= 0 || refund > payment.amountCents)
    throw new Error('Refund must be between 1 cent and the payment amount');
  if (refund === payment.amountCents)
    return { kind: 'full', paymentId: payment.id, refundCents: refund };
  return {
    kind: 'partial',
    paymentId: payment.id,
    refundCents: refund,
    remainingCents: payment.amountCents - refund,
    refundReference: refundRef(payment.id, idempotencyKey),
  };
}

// ---------------------------------------------------------------------------------------- payouts

export type PayoutPlan = {
  propertyId: string;
  month: string;
  collectedCents: Cents;
  paidOutCents: Cents;
  /** Amount still to send to the owner. */
  readyCents: Cents;
  /** Stable key: re-running the same state sends nothing new; new money yields a new key. */
  idempotencyKey: string;
};

/** Owner payout owed for a property in a month: rent collected (net of refunds) minus prior payouts. */
export function planOwnerPayout(input: {
  propertyId: string;
  month: string;
  payments: LedgerPayment[];
  priorPayoutCents: Cents[];
}): PayoutPlan {
  const { propertyId, month } = input;
  const collectedCents = input.payments
    .filter((p) => p.status === 'SUCCEEDED' && p.paidAt && monthKey(p.paidAt) === month)
    .reduce((sum, p) => sum + p.amountCents, 0);
  const paidOutCents = input.priorPayoutCents.reduce((a, b) => a + b, 0);
  return {
    propertyId,
    month,
    collectedCents,
    paidOutCents,
    readyCents: Math.max(0, collectedCents - paidOutCents),
    idempotencyKey: `payout:${propertyId}:${month}:to-${collectedCents}`,
  };
}
