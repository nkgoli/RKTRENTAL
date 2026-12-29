/**
 * Move-in charges a lease creates when it is sent or activated: the prorated first billing period, the
 * security deposit and the optional move-in fee and pet deposit. Everything here is idempotent:
 * each charge carries a deterministic key in Charge.description. Proration has its own key, while
 * regular rent begins at the first due day on or after the lease starts, and is by the day as well in
 * a last month that the lease doesn't run through.
 */
import type { Prisma } from '@prisma/client';
import { renewedLeaseId } from '@/lib/leases/core';
import {
  addMonths,
  assertCents,
  baseRentOn,
  chargeData,
  countDays,
  dayBefore,
  dueDayOn,
  isLeaseRent,
  missingRent,
  monthKey,
  monthStart,
  partKey,
  priceOf,
  rentDueDate,
  rentForDays,
  rentMonth,
  rentMonthOn,
  rentTerms,
  startOfUtcDay,
  toCents,
  type Cents,
  type ChargeKindName,
  type LeaseTerms,
  type LedgerCharge,
  type NewCharge,
  type RentExtra,
  type RentSchedule,
} from './core';

export type SetupChargeKind = 'deposit' | 'move-in-fee' | 'pet-deposit';

export const setupKey = (kind: SetupChargeKind, leaseId: string) => `setup:${kind}:${leaseId}`;

export type SetupFees = {
  monthlyRentCents: Cents;
  /** What is charged with the rent, or taken off it. */
  extras: readonly RentExtra[];
  depositCents: Cents;
  moveInFeeCents: Cents;
  petDepositCents: Cents;
  /** Charge the days before the first rent due day. */
  prorateFirstMonth: boolean;
  /** Charge only the days of a last month that isn't whole. */
  prorateLastMonth?: boolean;
  rentDueDay?: number;
};

/** Rent for the days of a month that isn't whole: the first or the last one of a lease. */
export type Proration = {
  month: string;
  cents: Cents;
  days: number;
  daysInMonth: number;
  from: Date;
  to: Date;
};

export type SetupCharge = {
  kind: ChargeKindName;
  amountCents: Cents;
  dueDate: Date;
  coversThrough?: Date;
  description: string;
  /** Wizard wording, e.g. "Prorated May rent". */
  label: string;
};

const monthLabel = (date: Date) =>
  date.toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' });

/** The first day that rent is due on after the lease starts. */
export function firstDueAfter(startDate: Date, dueDay = 1): Date {
  const start = startOfUtcDay(startDate);
  const month = monthKey(start);
  return rentDueDate(start.getUTCDate() < dueDay ? month : addMonths(month, 1), dueDay);
}

/** Rent for the first days of a lease, with what comes with it. */
function firstDays(startDate: Date, endDate: Date, fees: SetupFees): Proration | null {
  const { monthlyRentCents, rentDueDay, prorateFirstMonth: isCharged } = fees;
  const days = isCharged
    ? prorateFirstMonth(startDate, monthlyRentCents, endDate, rentDueDay)
    : null;
  return days && { ...days, cents: priceOf({ ...fees, steps: null }, days.from, days.to) };
}

const prorate = (from: Date, to: Date, monthlyRentCents: Cents, dueDay: number): Proration => ({
  month: monthKey(from),
  cents: rentForDays(monthlyRentCents, from, to, dueDay),
  days: countDays(from, to),
  daysInMonth: rentMonth(from, dueDay).days,
  from,
  to,
});

/**
 * Rent from lease start through the day before its first regular due date, or null when the
 * lease starts on the due day. The lease end caps the partial billing period.
 */
export function prorateFirstMonth(
  startDate: Date,
  monthlyRentCents: Cents,
  endDate?: Date,
  dueDay = 1,
): Proration | null {
  assertCents(monthlyRentCents);
  const start = startOfUtcDay(startDate);
  if (start.getUTCDate() === dueDay || monthlyRentCents <= 0) return null;
  const { until } = rentMonth(start, dueDay);
  const to = endDate && startOfUtcDay(endDate) < until ? startOfUtcDay(endDate) : until;
  return to < start ? null : prorate(start, to, monthlyRentCents, dueDay);
}

/** Whether a lease ends partway through a month of rent. The one it starts in is its first month. */
export function endsMidMonth(startDate: Date, endDate: Date, dueDay = 1): boolean {
  const { from, until } = rentMonth(endDate, dueDay);
  return startOfUtcDay(endDate) < until && from >= startOfUtcDay(startDate);
}

/** Rent from the last due day through the lease end, or null when that is a whole month. */
export function prorateLastMonth(
  startDate: Date,
  monthlyRentCents: Cents,
  endDate: Date,
  dueDay = 1,
): Proration | null {
  assertCents(monthlyRentCents);
  if (monthlyRentCents <= 0 || !endsMidMonth(startDate, endDate, dueDay)) return null;
  const end = startOfUtcDay(endDate);
  return prorate(rentMonth(end, dueDay).from, end, monthlyRentCents, dueDay);
}

/** The one-time charges created for a lease, in the order they appear on a statement. */
export function planSetupCharges(input: {
  leaseId: string;
  startDate: Date;
  endDate: Date;
  fees: SetupFees;
}): SetupCharge[] {
  const { leaseId, startDate, endDate, fees } = input;
  const dueDate = startOfUtcDay(startDate);
  const out: SetupCharge[] = [];
  const proration = firstDays(startDate, endDate, fees);
  if (proration) {
    const { cents, from, to } = proration;
    out.push({
      kind: 'RENT',
      amountCents: cents,
      dueDate,
      ...(to < rentMonth(from, fees.rentDueDay).until ? { coversThrough: to } : {}),
      description: partKey(leaseId, from),
      label: `Prorated rent · ${monthLabel(from)}`,
    });
  }
  const one = (kind: ChargeKindName, key: SetupChargeKind, cents: Cents, label: string) => {
    assertCents(cents);
    if (cents > 0)
      out.push({
        kind,
        amountCents: cents,
        dueDate,
        description: setupKey(key, leaseId),
        label,
      });
  };
  one('DEPOSIT', 'deposit', fees.depositCents, 'Security deposit');
  one('OTHER', 'move-in-fee', fees.moveInFeeCents, 'Move-in fee');
  one('DEPOSIT', 'pet-deposit', fees.petDepositCents, 'Pet deposit');
  return out;
}

export type PreviewRow = {
  date: Date;
  label: string;
  amountCents: Cents;
  group: 'move-in' | 'monthly';
};

export type ChargesPreview = {
  moveIn: PreviewRow[];
  moveInTotalCents: Cents;
  monthly: PreviewRow[];
  proration: Proration | null;
};

/**
 * What the Payments ledger will hold after the lease is sent: the move-in charges, then one rent
 * row per month the lease covers, and the next one if it goes on after its end date. Months before
 * `asOf`'s month are left out because the ledger never backfills rent for them.
 */
export function previewScheduledCharges(input: {
  startDate: Date;
  endDate: Date;
  goesOn?: boolean;
  fees: SetupFees;
  asOf: Date;
}): ChargesPreview {
  const { startDate, endDate, goesOn = false, fees, asOf } = input;
  const setup = planSetupCharges({ leaseId: 'preview', startDate, endDate, fees });
  const proration = firstDays(startDate, endDate, fees);
  const moveIn = setup.map((c): PreviewRow => ({
    date: c.dueDate,
    label: c.label,
    amountCents: c.amountCents,
    group: 'move-in',
  }));
  const first = [monthKey(startDate), monthKey(asOf)].sort()[1];
  const last = [monthKey(endDate), goesOn ? addMonths(first, 1) : ''].sort()[1];
  const schedule: RentSchedule = {
    id: 'preview',
    status: 'ACTIVE',
    startDate,
    endDate,
    term: goesOn ? 'FIXED_THEN_MONTHLY' : 'FIXED',
    nextStart: null,
    lateFeeCents: 0,
    graceDays: 0,
    steps: null,
    ...fees,
  };
  const monthly = missingRent(schedule, [], first, last).map(
    ({ dueDate, amountCents, coversThrough }): PreviewRow => ({
      date: dueDate,
      label: coversThrough ? `Prorated rent · ${monthLabel(dueDate)}` : 'Monthly rent',
      amountCents,
      group: 'monthly',
    }),
  );
  return {
    moveIn,
    moveInTotalCents: moveIn.reduce((sum, row) => sum + row.amountCents, 0),
    monthly,
    proration,
  };
}

/**
 * Writes the lease's move-in charges inside the caller's transaction. Charges that already exist
 * (by key) are skipped, so activating or sending twice never doubles them. Returns how many were added.
 */
export async function ensureSetupCharges(
  tx: Prisma.TransactionClient,
  input: {
    organizationId: string;
    leaseId: string;
    startDate: Date;
    endDate: Date;
    fees: SetupFees;
  },
): Promise<number> {
  const { organizationId, leaseId } = input;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`lease:${leaseId}`}))`;
  const planned = planSetupCharges(input);
  if (!planned.length) return 0;
  const existing = await tx.charge.findMany({
    where: { organizationId, leaseId, description: { in: planned.map((c) => c.description) } },
    select: { description: true },
  });
  const have = new Set(existing.map((c) => c.description));
  const data = planned
    .filter((c) => !have.has(c.description))
    .map((c) => chargeData(organizationId, { leaseId, ...c }));
  if (data.length) await tx.charge.createMany({ data });
  return data.length;
}

/** What the landlord already holds from the lease being renewed; only an increase is charged. */
export async function heldDeposits(
  tx: Prisma.TransactionClient,
  organizationId: string,
  renewsLeaseId: string | null,
) {
  const source =
    renewsLeaseId &&
    (await tx.lease.findFirst({
      where: { id: renewsLeaseId, organizationId },
      select: { deposit: true, petDeposit: true },
    }));
  return {
    deposit: source ? toCents(source.deposit) : 0,
    petDeposit: source ? toCents(source.petDeposit ?? '0') : 0,
  };
}

/** Nobody is charged for months that have gone by because a date was put right. */
export const chargesAgain = (startDate: Date, now: Date) => startDate >= monthStart(monthKey(now));

/** Its first days were from before the app charged anything. */
const startsLater = ({ chargedFrom, startDate }: Pick<LeaseTerms, 'chargedFrom' | 'startDate'>) =>
  Boolean(chargedFrom && chargedFrom > startDate);

/**
 * Rent for the days before the first regular one, where it was never charged. If some of them are
 * charged already, it is for those before them.
 */
export function missingFirstRent(
  lease: Pick<
    LeaseTerms,
    | 'id'
    | 'startDate'
    | 'endDate'
    | 'monthlyRentCents'
    | 'rentDueDay'
    | 'steps'
    | 'extras'
    | 'prorateFirstMonth'
  >,
  charges: Pick<LedgerCharge, 'kind' | 'dueDate' | 'description'>[],
): NewCharge | null {
  const { id: leaseId, startDate, endDate } = lease;
  if (lease.prorateFirstMonth === false) return null;
  // Where all of it is taken off, that is on the ledger too: as settled.
  const first = prorateFirstMonth(
    startDate,
    baseRentOn(lease, startDate),
    endDate,
    dueDayOn(lease, startDate),
  );
  if (!first) return null;
  const { from, to } = first;
  const charged = charges
    .filter((charge) => isLeaseRent(charge) && charge.dueDate >= from && charge.dueDate <= to)
    .sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime())[0];
  const until = charged ? dayBefore(charged.dueDate) : to;
  if (until < from) return null;
  return {
    leaseId,
    kind: 'RENT',
    amountCents: priceOf(lease, from, until),
    dueDate: from,
    ...(until < rentMonthOn(lease, from).until ? { coversThrough: until } : {}),
    description: partKey(leaseId, from),
  };
}

/**
 * The same for a lease that begins on another day now. For a month gone by only where rent for that
 * day was charged already.
 */
export async function ensureFirstRent(
  tx: Prisma.TransactionClient,
  organizationId: string,
  leaseId: string,
  { charged, now }: { charged: boolean; now: Date },
): Promise<void> {
  const lease = await tx.lease.findFirst({
    where: { id: leaseId, organizationId },
    include: { charges: { where: { kind: 'RENT' } } },
  });
  if (!lease || startsLater(lease) || !(charged || chargesAgain(lease.startDate, now))) return;
  const first = missingFirstRent({ ...lease, ...rentTerms(lease) }, lease.charges);
  if (first)
    await tx.charge.create({ data: { ...chargeData(organizationId, first), createdAt: now } });
}

/** Persisted lease terms are the source for every activation path, including non-wizard drafts. */
export async function ensureLeaseSetupCharges(
  tx: Prisma.TransactionClient,
  organizationId: string,
  leaseId: string,
): Promise<number> {
  const lease = await tx.lease.findFirst({
    where: { id: leaseId, organizationId },
    include: { draft: { select: { data: true } } },
  });
  if (!lease) throw new Error('Lease not found for move-in charges');
  const held = await heldDeposits(tx, organizationId, renewedLeaseId(lease));
  const terms = rentTerms(lease);
  return ensureSetupCharges(tx, {
    organizationId,
    leaseId,
    startDate: lease.startDate,
    endDate: lease.endDate,
    fees: {
      monthlyRentCents: baseRentOn(terms, lease.startDate),
      extras: terms.extras,
      depositCents: Math.max(0, toCents(lease.deposit) - held.deposit),
      moveInFeeCents: toCents(lease.moveInFee ?? '0'),
      petDepositCents: Math.max(0, toCents(lease.petDeposit ?? '0') - held.petDeposit),
      prorateFirstMonth: (lease.prorateFirstMonth ?? true) && !startsLater(lease),
      rentDueDay: dueDayOn(terms, lease.startDate),
    },
  });
}
