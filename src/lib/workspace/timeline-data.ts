import { db } from '@/lib/db/client';
import { unitScopeWhere, type ScopeFilter } from '@/lib/workspace/scope';
import {
  ensureRentCharges,
  homeLeases,
  leaseLedger,
  leasesBehind,
  startOfUtcDay,
} from '@/lib/ledger';
import { agreementText } from '@/lib/leases/core';
import { goesOn, nextStarts, spanOf } from '@/lib/leases/current';
import { buildTimeline, type Timeline } from './timeline';
import { todayIn } from '@/lib/reader-day';
import { reminderAbout, reminderContent } from '@/lib/notifications/reminder-content';
import { unitName } from '@/lib/properties/format';

/** Timeline for a property (one row per unit) or, with a unit in scope, for that unit alone. */
export async function loadWorkspaceTimeline(organizationId: string, scope: ScopeFilter, now = new Date(), zone?: string): Promise<Timeline> {
  const [units, leases] = await Promise.all([
    db.unit.findMany({
      where: { organizationId, status: { not: 'ARCHIVED' }, ...(scope.propertyId ? { propertyId: scope.propertyId } : {}), ...(scope.unitId ? { id: scope.unitId } : {}) },
      orderBy: { number: 'asc' },
      select: { id: true, number: true, isImplicit: true },
    }),
    db.lease.findMany({
      where: { organizationId, ...unitScopeWhere(scope) },
      omit: agreementText,
      include: { tenants: { include: { tenant: true }, orderBy: { isPrimary: 'desc' } } },
    }),
  ]);
  const starts = nextStarts(leases);
  return buildTimeline(
    units.map((unit) => ({ id: unit.id, label: unit.isImplicit ? 'Whole property' : unitName(unit.number) })),
    leases.map((lease) => {
      const { end, monthly } = spanOf(lease, now, starts.get(lease.id));
      return {
        id: lease.id,
        unitId: lease.unitId,
        status: lease.status,
        startDate: lease.startDate,
        endDate: goesOn(lease) ? end : lease.endDate,
        monthly: Boolean(monthly),
        goesOn: goesOn(lease),
        monthlyRent: Number(lease.monthlyRent),
        tenantName: lease.tenants[0]?.tenant.name ?? null,
      };
    }),
    now,
    new Date(todayIn(zone, now)),
  );
}

/** `month` is any day of it: the month in UTC, which decides what is due. */
export type PaymentsMonth = { month?: Date; dueCents: number; paidCents: number; outstandingCents: number; lateCount: number; hasCharges: boolean; overdue?: { amountCents: number; leaseCount: number } };

/** Includes former leases with arrears. Uses the dispatch service's exact eligibility rules. */
export async function loadReminderLeases(organizationId: string, scope: ScopeFilter, now = new Date(), leaseId?: string) {
  const where = {
    organizationId,
    status: { not: 'DRAFT' as const },
    ...unitScopeWhere(scope),
    ...(leaseId ? { id: leaseId } : {}),
  };
  const behind = { in: await leasesBehind(organizationId, where, startOfUtcDay(now)) };
  const leases = await db.lease.findMany({
    where,
    omit: agreementText,
    include: {
      ...reminderAbout,
      charges: { where: { leaseId: behind }, orderBy: { id: 'asc' } },
      payments: {
        where: { OR: [{ leaseId: behind }, { status: 'PENDING' }] },
        orderBy: { id: 'asc' },
      },
    },
    orderBy: [{ startDate: 'desc' }, { id: 'asc' }],
  });
  // Settled leases come without their charges, so nobody else is given what looks like a ledger.
  return leases.map(({ charges, payments, ...lease }) => {
    const ledger = { ...lease, charges, payments };
    return {
      lease,
      EMAIL: reminderContent(ledger, 'EMAIL', now).snapshot,
      SMS: reminderContent(ledger, 'SMS', now).snapshot,
    };
  });
}

/** This month's charges and what was collected against them, from the same ledger the Payments tab uses. */
export async function loadPaymentsMonth(organizationId: string, scope: ScopeFilter, now = new Date()): Promise<PaymentsMonth> {
  await ensureRentCharges(organizationId, now);
  const [leases, reminders] = await Promise.all([
    db.lease.findMany({
      where: { organizationId, status: 'ACTIVE', ...unitScopeWhere(scope) },
      omit: agreementText,
      include: { unit: { select: { leases: homeLeases } }, charges: true, payments: true },
    }),
    loadReminderLeases(organizationId, scope, now),
  ]);
  const rows = leases
    .flatMap((lease) => leaseLedger(lease, now).rows)
    .filter((row) => row.dueDate.getUTCFullYear() === now.getUTCFullYear() && row.dueDate.getUTCMonth() === now.getUTCMonth());
  const dueCents = rows.reduce((sum, row) => sum + row.amountCents, 0);
  const paidCents = rows.reduce((sum, row) => sum + Math.min(row.paidCents, row.amountCents), 0);
  return {
    month: now,
    dueCents,
    paidCents,
    outstandingCents: Math.max(dueCents - paidCents, 0),
    lateCount: rows.filter((row) => row.status === 'LATE').length,
    hasCharges: dueCents > 0,
    overdue: {
      amountCents: reminders.reduce((sum, row) => sum + row.EMAIL.amountCents, 0),
      leaseCount: reminders.filter((row) => row.EMAIL.amountCents > 0).length,
    },
  };
}
