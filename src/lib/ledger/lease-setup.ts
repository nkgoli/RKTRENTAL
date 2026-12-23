/**
 * Move-in charges a lease creates when it is sent or activated: the prorated first billing period, the
 * security deposit and the optional move-in fee and pet deposit. Everything here is idempotent:
 * each charge carries a deterministic key in Charge.description. Proration has its own key, while
 * regular rent begins at the first due day on or after the lease starts.
 */
import type { Prisma } from '@prisma/client';
import { renewedLeaseId } from '@/lib/leases/core';
import {
  addMonths,
  assertCents,
  centsToDecimal,
  monthKey,
  rentDueDate,
  startOfUtcDay,
  toCents,
  type Cents,
  type ChargeKindName,
} from './core';

export type SetupChargeKind = 'deposit' | 'move-in-fee' | 'pet-deposit';

export const setupKey = (kind: SetupChargeKind, leaseId: string) => `setup:${kind}:${leaseId}`;

export type SetupFees = {
  monthlyRentCents: Cents;
  depositCents: Cents;
  moveInFeeCents: Cents;
  petDepositCents: Cents;
  /** Charge only the days before the first selected rent due day. */
  prorateFirstMonth: boolean;
  rentDueDay?: number;
};

export type FirstMonthProration = {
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
  description: string;
  /** Wizard wording, e.g. "Prorated May rent". */
  label: string;
};

const DAY_MS = 86_400_000;

const monthLabel = (date: Date) =>
  date.toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' });

/** The first day that rent is due on after the lease starts. */
export function firstDueAfter(startDate: Date, dueDay = 1): Date {
  const start = startOfUtcDay(startDate);
  const month = monthKey(start);
  return rentDueDate(start.getUTCDate() < dueDay ? month : addMonths(month, 1), dueDay);
}

/**
 * Rent from lease start through the day before its first regular due date, or null when the
 * lease starts on the due day. The lease end caps the partial billing period.
 */
export function prorateFirstMonth(
  startDate: Date,
  monthlyRentCents: Cents,
  endDate?: Date,
  dueDay = 1,
): FirstMonthProration | null {
  assertCents(monthlyRentCents);
  const start = startOfUtcDay(startDate);
  if (start.getUTCDate() === dueDay || monthlyRentCents <= 0) return null;
  const nextDue = firstDueAfter(start, dueDay);
  const previousDue = rentDueDate(addMonths(monthKey(nextDue), -1), dueDay);
  const cycleEnd = new Date(nextDue.getTime() - DAY_MS);
  const daysInMonth = Math.round((nextDue.getTime() - previousDue.getTime()) / DAY_MS);
  const to = endDate && startOfUtcDay(endDate) < cycleEnd ? startOfUtcDay(endDate) : cycleEnd;
  if (to < start) return null;
  const days = Math.round((to.getTime() - start.getTime()) / DAY_MS) + 1;
  return {
    month: monthKey(start),
    cents: Math.round((monthlyRentCents * days) / daysInMonth),
    days,
    daysInMonth,
    from: start,
    to,
  };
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
  const proration = fees.prorateFirstMonth
    ? prorateFirstMonth(startDate, fees.monthlyRentCents, endDate, fees.rentDueDay)
    : null;
  if (proration)
    out.push({
      kind: 'RENT',
      amountCents: proration.cents,
      dueDate,
      description: `prorated:${leaseId}:${proration.from.toISOString().slice(0, 10)}`,
      label: `Prorated rent · ${monthLabel(proration.from)}`,
    });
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
  proration: FirstMonthProration | null;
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
  const proration = fees.prorateFirstMonth
    ? prorateFirstMonth(startDate, fees.monthlyRentCents, endDate, fees.rentDueDay)
    : null;
  const moveIn = setup.map((c): PreviewRow => ({
    date: c.dueDate,
    label: c.label,
    amountCents: c.amountCents,
    group: 'move-in',
  }));
  const monthly: PreviewRow[] = [];
  if (fees.monthlyRentCents > 0) {
    const first = [monthKey(startDate), monthKey(asOf)].sort()[1];
    const last = [monthKey(endDate), goesOn ? addMonths(first, 1) : ''].sort()[1];
    for (let month = first; month <= last; month = addMonths(month, 1)) {
      const date = rentDueDate(month, fees.rentDueDay);
      if (date < startOfUtcDay(startDate)) continue;
      if (!goesOn && date > startOfUtcDay(endDate)) continue;
      monthly.push({
        date,
        label: 'Monthly rent',
        amountCents: fees.monthlyRentCents,
        group: 'monthly',
      });
    }
  }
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
    .map((c) => ({
      organizationId,
      leaseId,
      kind: c.kind,
      amount: centsToDecimal(c.amountCents),
      dueDate: c.dueDate,
      description: c.description,
    }));
  if (data.length) await tx.charge.createMany({ data });
  return data.length;
}

/** What the landlord already holds from the lease being renewed; only an increase is charged. */
async function heldDeposits(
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
  return ensureSetupCharges(tx, {
    organizationId,
    leaseId,
    startDate: lease.startDate,
    endDate: lease.endDate,
    fees: {
      monthlyRentCents: toCents(lease.monthlyRent),
      depositCents: Math.max(0, toCents(lease.deposit) - held.deposit),
      moveInFeeCents: toCents(lease.moveInFee ?? '0'),
      petDepositCents: Math.max(0, toCents(lease.petDeposit ?? '0') - held.petDeposit),
      prorateFirstMonth: lease.prorateFirstMonth ?? true,
      rentDueDay: lease.rentDueDay ?? 1,
    },
  });
}
