import type { PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import {
  endsWithin,
  goesOn,
  hasEnded,
  hasStarted,
  neverStarted,
  nextLeases,
} from '@/lib/leases/current';
import { agreementText } from '@/lib/leases/core';
import { EVENT_LABEL, eventNote } from '@/lib/leases/events';
import { listMaintenanceBoard } from '@/lib/maintenance';
import {
  addMonths,
  computeBalance,
  formatUsd,
  homeLeases,
  isPastGrace,
  monthKey,
  monthStart,
  rentDueIn,
  rentSchedules,
  toCents,
  type RentSchedule,
} from '@/lib/ledger';
import { unitName } from '@/lib/properties/format';

type MoneyValue = { toString(): string } | string | number;

type ChangedCharge = {
  description: string | null;
  amount: MoneyValue;
  originalAmount: MoneyValue | null;
};

export type LedgerLease = {
  id: string;
  lateFee: MoneyValue;
  graceDays: number;
  charges: {
    id: string;
    leaseId: string;
    kind: 'RENT' | 'LATE_FEE' | 'DEPOSIT' | 'OTHER';
    amount: MoneyValue;
    dueDate: Date;
    description: string | null;
  }[];
  payments: {
    id: string;
    leaseId: string;
    amount: MoneyValue;
    status: 'PENDING' | 'SUCCEEDED' | 'FAILED' | 'REFUNDED';
    paidAt: Date | null;
    createdAt: Date;
  }[];
};

export type CollectionMonth = {
  key: string;
  label: string;
  dueCents: number;
  collectedCents: number;
};

export type ExpiringLease = {
  id: string;
  propertyId: string;
  unitId: string;
  tenantName: string;
  propertyName: string;
  unitLabel: string;
  rentCents: number;
  endDate: Date;
  /** Below zero once it has ended. */
  daysUntil: number;
};

export type DashboardActivity = {
  id: string;
  title: string;
  description: string;
  propertyName: string;
  propertyHref: string;
  unitLabel: string;
  unitHref: string;
  happenedAt: Date;
  status: string;
  tone: 'success' | 'warning' | 'danger' | 'info' | 'neutral';
  href: string;
};

export type DashboardData = {
  monthLabel: string;
  unitsOccupied: number;
  unitsTotal: number;
  propertyCount: number;
  occupancyPercent: number;
  overdueCents: number;
  overdueLeaseCount: number;
  openApplications: number;
  openMaintenanceRequests: number;
  urgentMaintenanceRequests: number;
  expiringLeases: ExpiringLease[];
  activity: DashboardActivity[];
};

const DAY_MS = 86_400_000;
export const EXPIRING_WINDOW_DAYS = 90;
type DashboardMaintenanceRequest = { status: string; priority: string };

function utcDay(date: Date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

/** The trailing windows the rent collection chart can show, in months. */
export const COLLECTION_RANGES = { '6M': 6, '12M': 12, '2Y': 24, '5Y': 60 } as const;
export type CollectionRange = keyof typeof COLLECTION_RANGES;

export function collectionRangeFrom(value: string | undefined | null): CollectionRange {
  return value && value in COLLECTION_RANGES ? (value as CollectionRange) : '6M';
}

const monthsBack = (now: Date, length: number) =>
  Array.from({ length }, (_, index) => addMonths(monthKey(now), index - (length - 1)));

/** What managers made of charges, by their keys. */
const changedCharges = (charges: readonly ChangedCharge[]) =>
  new Map(
    charges.flatMap(({ description, amount, originalAmount }) =>
      description && originalAmount !== null ? [[description, toCents(amount)] as const] : [],
    ),
  );

/** Rent that came due in each of the last `length` months, beside the money that was `received` in it. */
function collectionMonths(
  schedules: readonly RentSchedule[],
  received: ReadonlyMap<string, number>,
  now: Date,
  length = 6,
  charges: readonly ChangedCharge[] = [],
): CollectionMonth[] {
  const started = schedules.filter((lease) => !neverStarted(lease));
  const changed = changedCharges(charges);
  return monthsBack(now, length).map((key) => ({
    key,
    label: monthStart(key).toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' }),
    dueCents: started.reduce((sum, lease) => sum + rentDueIn(lease, key, changed), 0),
    collectedCents: received.get(key) ?? 0,
  }));
}

/**
 * The months of the rent collection chart, whatever became of the leases: also with what came in from
 * somebody who had left by then. Payments are summed in SQL, so five years of them cost one query.
 */
async function loadCollectionSeries(
  organizationId: string,
  now: Date,
  length: number,
  client: PrismaClient = db,
): Promise<CollectionMonth[]> {
  const months = monthsBack(now, length);
  const [leases, received, charges] = await Promise.all([
    client.lease.findMany({
      where: {
        organizationId,
        status: { not: 'DRAFT' },
        unit: { property: { archivedAt: null } },
      },
      select: {
        ...homeLeases.select,
        unitId: true,
        prorateLastMonth: true,
        monthlyFrom: true,
        monthlyRent: true,
        lateFee: true,
        graceDays: true,
      },
    }),
    client.$queryRaw<{ month: string; cents: bigint }[]>`
      SELECT to_char(p."paidAt", 'YYYY-MM') AS month, (SUM(p.amount) * 100)::bigint AS cents
      FROM "Payment" p
      JOIN "Lease" l ON l.id = p."leaseId" AND l."organizationId" = p."organizationId"
      JOIN "Unit" u ON u.id = l."unitId" AND u."organizationId" = l."organizationId"
      JOIN "Property" pr ON pr.id = u."propertyId" AND pr."organizationId" = u."organizationId"
      WHERE p."organizationId" = ${organizationId}
        AND p.status = 'SUCCEEDED'
        AND p."paidAt" >= ${monthStart(months[0])}
        AND p."paidAt" < ${monthStart(addMonths(monthKey(now), 1))}
        AND l.status <> 'DRAFT'
        AND pr."archivedAt" IS NULL
      GROUP BY 1`,
    client.charge.findMany({
      where: {
        organizationId,
        kind: 'RENT',
        originalAmount: { not: null },
        dueDate: { gte: monthStart(months[0]) },
      },
      select: { description: true, amount: true, originalAmount: true },
    }),
  ]);
  const schedules = [...rentSchedules(leases).values()];
  const cents = new Map(received.map((row) => [row.month, Number(row.cents)]));
  return collectionMonths(schedules, cents, now, length, charges);
}

function overdueSummary(leases: readonly LedgerLease[], asOf: Date) {
  let overdueCents = 0;
  const overdueLeaseIds = new Set<string>();

  for (const lease of leases) {
    const balance = computeBalance(
      lease.charges.map((charge) => ({
        id: charge.id,
        leaseId: charge.leaseId,
        kind: charge.kind,
        amountCents: toCents(charge.amount),
        dueDate: charge.dueDate,
        description: charge.description,
      })),
      lease.payments.map((payment) => ({
        id: payment.id,
        leaseId: payment.leaseId,
        amountCents: toCents(payment.amount),
        status: payment.status,
        paidAt: payment.paidAt,
        createdAt: payment.createdAt,
      })),
      asOf,
    );

    for (const allocation of balance.allocations) {
      if (allocation.outstandingCents <= 0) continue;
      const overdueRent =
        allocation.charge.kind === 'RENT' &&
        isPastGrace(allocation.charge.dueDate, lease.graceDays, asOf);
      const postedLateFee = allocation.charge.kind === 'LATE_FEE';
      if (overdueRent || postedLateFee) {
        overdueCents += allocation.outstandingCents;
        overdueLeaseIds.add(lease.id);
      }
    }
  }

  return { overdueCents, overdueLeaseCount: overdueLeaseIds.size };
}

const appStatus = {
  SUBMITTED: 'Submitted',
  SCREENING: 'Screening',
  REVIEW: 'Review',
  APPROVED: 'Approved',
  DECLINED: 'Declined',
} as const;

function eventTone(kind: string): DashboardActivity['tone'] {
  if (kind === 'SIGNED' || kind === 'COMPLETED' || kind === 'RENEWED') return 'success';
  if (kind === 'DECLINED') return 'danger';
  if (kind === 'NOTICE_GIVEN') return 'warning';
  return 'info';
}

function paymentActivityTone(status: string): DashboardActivity['tone'] {
  if (status === 'SUCCEEDED') return 'success';
  if (status === 'PENDING') return 'warning';
  if (status === 'FAILED' || status === 'REFUNDED') return 'danger';
  return 'neutral';
}

export async function loadDashboardData(
  organizationId: string,
  now = new Date(),
  client: PrismaClient = db,
  maintenanceBoard: (organizationId: string) => Promise<DashboardMaintenanceRequest[]> = listMaintenanceBoard,
): Promise<DashboardData> {
  if (!organizationId.trim()) throw new Error('organizationId is required');

  const today = utcDay(now);
  const todayEnd = new Date(today.getTime() + DAY_MS - 1);
  const month = monthKey(now);
  const currentMonthStart = monthStart(month);
  const nextMonthStart = monthStart(addMonths(month, 1));
  const activitySince = new Date(today.getTime() - 30 * DAY_MS);
  const lately = { gte: activitySince };

  const [units, leases, openApplications, recentApplications, maintenanceRequests] = await Promise.all([
    client.unit.findMany({
      where: {
        organizationId,
        status: { not: 'ARCHIVED' },
        property: { archivedAt: null },
      },
      select: { propertyId: true, status: true },
    }),
    client.lease.findMany({
      where: {
        organizationId,
        status: { not: 'DRAFT' },
        unit: { property: { archivedAt: null } },
        // One that is over is only here for its latest news.
        OR: [
          { status: 'ACTIVE' },
          { events: { some: { createdAt: lately } } },
          { payments: { some: { OR: [{ paidAt: lately }, { createdAt: lately }] } } },
        ],
      },
      omit: agreementText,
      include: {
        unit: { include: { property: true } },
        tenants: { include: { tenant: true }, orderBy: { isPrimary: 'desc' } },
        charges: { where: { organizationId }, orderBy: { dueDate: 'asc' } },
        payments: { where: { organizationId }, orderBy: { createdAt: 'asc' } },
        events: {
          where: { organizationId, createdAt: lately },
          include: { tenant: true },
          orderBy: { createdAt: 'desc' },
        },
      },
      // Many end on the same day. Those come in the order of the Leases page.
      orderBy: [{ endDate: 'asc' }, { createdAt: 'desc' }, { id: 'asc' }],
    }),
    client.application.count({
      where: {
        organizationId,
        status: { in: ['SUBMITTED', 'SCREENING', 'REVIEW'] },
        unit: { property: { archivedAt: null } },
      },
    }),
    client.application.findMany({
      where: {
        organizationId,
        createdAt: { gte: activitySince },
        unit: { property: { archivedAt: null } },
      },
      include: { unit: { include: { property: true } } },
      orderBy: { appliedAt: 'desc' },
      take: 10,
    }),
    maintenanceBoard(organizationId),
  ]);

  const openRequests = maintenanceRequests.filter(
    ({ status }) => status !== 'DONE' && status !== 'CANCELLED',
  );
  // As on the property pages: a home is taken from the day its lease is sent until it is ended.
  const unitsOccupied = units.filter((unit) => unit.status === 'OCCUPIED').length;
  const activeMonthLeases = leases.filter(
    (lease) =>
      lease.status === 'ACTIVE' &&
      lease.startDate < nextMonthStart &&
      (goesOn(lease) || lease.endDate >= currentMonthStart),
  );
  // Same scope as the Payments rent roll: leases running this month, not balances left on ended leases.
  const overdue = overdueSummary(activeMonthLeases, todayEnd);
  const next = nextLeases(leases);
  const expiryLeases: ExpiringLease[] = leases
    // One that is past its end date, and doesn't go on, waits for somebody to decide.
    .filter(
      (lease) =>
        lease.status === 'ACTIVE' &&
        hasStarted(lease, now) &&
        !next.has(lease.id) &&
        (hasEnded(lease, now) || endsWithin(lease, EXPIRING_WINDOW_DAYS, now)),
    )
    .map((lease) => ({
      id: lease.id,
      propertyId: lease.unit.property.id,
      unitId: lease.unit.id,
      tenantName: lease.tenants[0]?.tenant.name ?? 'Tenant not assigned',
      propertyName: lease.unit.property.name,
      unitLabel: lease.unit.isImplicit ? 'Single-unit' : unitName(lease.unit.number),
      rentCents: toCents(lease.monthlyRent),
      endDate: lease.endDate,
      daysUntil: Math.round((utcDay(lease.endDate).getTime() - today.getTime()) / DAY_MS),
    }));

  const activity: DashboardActivity[] = [];
  for (const lease of leases) {
    const tenantName = lease.tenants[0]?.tenant.name ?? 'Tenant';
    const propertyName = lease.unit.property.name;
    const unitLabel = lease.unit.isImplicit ? '' : unitName(lease.unit.number);
    const propertyHref = `/properties/${lease.unit.property.id}`;
    const unitHref = `/properties/${lease.unit.property.id}/units/${lease.unit.id}`;
    const href = `/leases/${lease.id}`;

    for (const event of lease.events) {
      const person = event.tenant?.name ?? tenantName;
      activity.push({
        id: `lease-event-${event.id}`,
        title: EVENT_LABEL[event.kind],
        description: [person, eventNote(event.message)].filter(Boolean).join(' · '),
        propertyName,
        propertyHref,
        unitLabel,
        unitHref,
        happenedAt: event.createdAt,
        status: event.kind === 'SIGNED' || event.kind === 'COMPLETED' ? 'Signed' : 'Lease',
        tone: eventTone(event.kind),
        href,
      });
    }

    for (const payment of lease.payments) {
      const happenedAt = payment.paidAt ?? payment.createdAt;
      if (happenedAt < activitySince) continue;
      const succeeded = payment.status === 'SUCCEEDED';
      activity.push({
        id: `payment-${payment.id}`,
        title: succeeded ? `${tenantName} paid rent` : `Payment ${payment.status.toLowerCase()}`,
        description: formatUsd(toCents(payment.amount)),
        propertyName,
        propertyHref,
        unitLabel,
        unitHref,
        happenedAt,
        status: payment.status === 'SUCCEEDED' ? 'Paid' : payment.status[0] + payment.status.slice(1).toLowerCase(),
        tone: paymentActivityTone(payment.status),
        href,
      });
    }
  }

  for (const application of recentApplications) {
    activity.push({
      id: `application-${application.id}`,
      title: 'New rental application',
      description: application.applicantName,
      propertyName: application.unit.property.name,
      propertyHref: `/properties/${application.unit.property.id}`,
      unitLabel: application.unit.isImplicit ? '' : unitName(application.unit.number),
      unitHref: `/properties/${application.unit.property.id}/units/${application.unit.id}`,
      happenedAt: application.appliedAt,
      status: appStatus[application.status],
      tone:
        application.status === 'REVIEW'
          ? 'success'
          : application.status === 'DECLINED'
            ? 'danger'
            : 'warning',
      href: `/applications?applicant=${encodeURIComponent(application.id)}`,
    });
  }

  activity.sort((a, b) => b.happenedAt.getTime() - a.happenedAt.getTime());

  return {
    monthLabel: currentMonthStart.toLocaleDateString('en-US', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }),
    unitsOccupied,
    unitsTotal: units.length,
    propertyCount: new Set(units.map((unit) => unit.propertyId)).size,
    occupancyPercent: units.length ? Math.round((unitsOccupied / units.length) * 100) : 0,
    overdueCents: overdue.overdueCents,
    overdueLeaseCount: overdue.overdueLeaseCount,
    openApplications,
    openMaintenanceRequests: openRequests.length,
    urgentMaintenanceRequests: openRequests.filter(({ priority }) => priority === 'URGENT').length,
    expiringLeases: expiryLeases.slice(0, 6),
    activity: activity.slice(0, 6),
  };
}

export { collectionMonths, loadCollectionSeries, overdueSummary };
