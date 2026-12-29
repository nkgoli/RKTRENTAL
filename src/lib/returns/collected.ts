import { Prisma, type PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { neverStarted } from '@/lib/leases/current';
import {
  addMonths,
  homeLeases,
  monthKey,
  monthStart,
  rentDueIn,
  rentSchedules,
  toCents,
  type RentSchedule,
} from '@/lib/ledger';
import { depositsIn } from '@/lib/ledger/deposits';

type MoneyValue = { toString(): string } | string | number;

type ChangedCharge = {
  description: string | null;
  amount: MoneyValue;
  originalAmount: MoneyValue | null;
};

export type CollectionMonth = {
  key: string;
  label: string;
  dueCents: number;
  collectedCents: number;
};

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
export function collectionMonths(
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
 * What came in month by month, without deposits, beside the rent that was due, of one property or of
 * all: whatever became of the leases, and also from somebody who had left by then. Payments are summed
 * in SQL, so five years of them cost one query.
 */
export async function loadCollectionSeries(
  organizationId: string,
  now: Date,
  length: number,
  client: PrismaClient = db,
  propertyId?: string,
): Promise<CollectionMonth[]> {
  const months = monthsBack(now, length);
  const held = await depositsIn(organizationId, client, now);
  const [leases, received, charges] = await Promise.all([
    client.lease.findMany({
      where: {
        organizationId,
        status: { not: 'DRAFT' },
        unit: { propertyId, property: { archivedAt: null } },
      },
      select: {
        ...homeLeases.select,
        unitId: true,
        rentExtras: true,
        comingRent: true,
        prorateLastMonth: true,
        monthlyFrom: true,
        monthlyRent: true,
        lateFee: true,
        graceDays: true,
      },
    }),
    client.$queryRaw<{ month: string; cents: bigint }[]>`
      SELECT to_char(p."paidAt", 'YYYY-MM') AS month,
             (SUM(p.amount - COALESCE(held.amount, 0)) * 100)::bigint AS cents
      FROM "Payment" p
      LEFT JOIN (${held}) held ON held."paymentId" = p.id
      JOIN "Lease" l ON l.id = p."leaseId" AND l."organizationId" = p."organizationId"
      JOIN "Unit" u ON u.id = l."unitId" AND u."organizationId" = l."organizationId"
      JOIN "Property" pr ON pr.id = u."propertyId" AND pr."organizationId" = u."organizationId"
      WHERE p."organizationId" = ${organizationId}
        AND p.status = 'SUCCEEDED'
        AND p."paidAt" >= ${monthStart(months[0])}
        AND p."paidAt" < ${monthStart(addMonths(monthKey(now), 1))}
        AND l.status <> 'DRAFT'
        AND pr."archivedAt" IS NULL
        ${propertyId ? Prisma.sql`AND pr.id = ${propertyId}` : Prisma.empty}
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
