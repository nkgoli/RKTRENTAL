import type { PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { EXPENSE_CATEGORY_LABELS, type ExpenseCategoryValue } from '@/lib/expenses/core';
import { toCents } from '@/lib/ledger/core';
import { depositsIn } from '@/lib/ledger/deposits';
import { currentPerHome } from '@/lib/leases/current';
import { listMortgages, loansByMonth } from '@/lib/mortgages/service';
import { purchaseOf } from './purchase';
import { computeReturns, portfolioReturns, recordedIn, type ReturnsMetrics } from './core';
import {
  bucketSeries,
  monthsIn,
  periodKeyFrom,
  resolvePeriod,
  yearlyTotals,
  type ResolvedPeriod,
  type YearlyPoint,
} from './period';

export type PropertyReturns = {
  propertyId: string;
  propertyName: string;
  units: number;
  occupied: number;
  metrics: ReturnsMetrics;
};

export type MonthlyPoint = { month: string; incomeCents: number; expensesCents: number };

const isoDay = (date: Date) => date.toISOString().slice(0, 10);

type Range = Pick<ResolvedPeriod, 'start' | 'end'>;
type IncomeRow = { propertyId: string; month: string; cents: number };
type ExpenseRow = { propertyId: string; category: ExpenseCategoryValue; month: string; cents: number };

/**
 * Settled rent per property and month, summed in SQL (never row by row in
 * JS): a few hundred rows come back however many payments the ledger holds.
 */
export async function aggregateIncome(
  client: PrismaClient,
  organizationId: string,
  period: Range,
): Promise<IncomeRow[]> {
  const rows = await client.$queryRaw<{ propertyId: string; month: string; cents: bigint }[]>`
    SELECT u."propertyId" AS "propertyId",
           to_char(date_trunc('month', p."paidAt"), 'YYYY-MM') AS month,
           (SUM(p.amount - COALESCE(held.amount, 0)) * 100)::bigint AS cents
    FROM "Payment" p
    LEFT JOIN (${depositsIn(organizationId)}) held ON held."paymentId" = p.id
    JOIN "Lease" l ON l.id = p."leaseId" AND l."organizationId" = p."organizationId"
    JOIN "Unit" u ON u.id = l."unitId" AND u."organizationId" = l."organizationId"
    JOIN "Property" home ON home.id = u."propertyId" AND home."archivedAt" IS NULL
    WHERE p."organizationId" = ${organizationId}
      AND p.status = 'SUCCEEDED'
      AND p."paidAt" >= ${isoDay(period.start)}::timestamp
      AND p."paidAt" < ${isoDay(period.end)}::timestamp
    GROUP BY 1, 2`;
  return rows.map((row) => ({ ...row, cents: Number(row.cents) }));
}

/** The same for what was spent, by category. */
export async function aggregateExpenses(
  client: PrismaClient,
  organizationId: string,
  period: Range,
): Promise<ExpenseRow[]> {
  const rows = await client.$queryRaw<
    { propertyId: string; category: ExpenseCategoryValue; month: string; cents: bigint }[]
  >`
    SELECT e."propertyId" AS "propertyId",
           e.category::text AS category,
           to_char(date_trunc('month', e."occurredOn"), 'YYYY-MM') AS month,
           (SUM(e.amount) * 100)::bigint AS cents
    FROM "Expense" e
    JOIN "Property" home ON home.id = e."propertyId" AND home."archivedAt" IS NULL
    WHERE e."organizationId" = ${organizationId}
      AND e."occurredOn" >= ${isoDay(period.start)}::date
      AND e."occurredOn" < ${isoDay(period.end)}::date
    GROUP BY 1, 2, 3`;
  return rows.map((row) => ({ ...row, cents: Number(row.cents) }));
}

/**
 * The month (YYYY-MM) of the first rent or cost of every property that has any, or of one of them:
 * its yearly rates count from there. A deposit is no rent, and may be paid long before.
 */
export async function firstRecords(
  client: PrismaClient,
  organizationId: string,
  propertyId: string | null = null,
): Promise<Map<string, string>> {
  const rows = await client.$queryRaw<{ propertyId: string; month: string }[]>`
    SELECT "propertyId", to_char(MIN(day), 'YYYY-MM') AS month
    FROM (
      SELECT u."propertyId", p."paidAt" AS day
      FROM "Payment" p
      LEFT JOIN (${depositsIn(organizationId)}) held ON held."paymentId" = p.id
      JOIN "Lease" l ON l.id = p."leaseId" AND l."organizationId" = p."organizationId"
      JOIN "Unit" u ON u.id = l."unitId" AND u."organizationId" = l."organizationId"
      WHERE p."organizationId" = ${organizationId}
        AND p.status = 'SUCCEEDED'
        AND p."paidAt" IS NOT NULL
        AND p.amount <> COALESCE(held.amount, 0)
      UNION ALL
      SELECT e."propertyId", e."occurredOn"
      FROM "Expense" e
      WHERE e."organizationId" = ${organizationId} AND e.amount <> 0
    ) record
    WHERE ${propertyId}::text IS NULL OR "propertyId" = ${propertyId}
    GROUP BY 1`;
  return new Map(rows.map((row) => [row.propertyId, row.month]));
}

/**
 * Month of the oldest settled payment or expense, for the "All" range: of one
 * property when given, or of all that aren't archived. Two index-backed MIN aggregates.
 */
export async function loadEarliestActivity(
  organizationId: string,
  propertyId?: string,
  client: PrismaClient = db,
): Promise<Date | null> {
  const property = propertyId ? undefined : { archivedAt: null };
  const [payment, expense] = await Promise.all([
    client.payment.aggregate({
      _min: { paidAt: true },
      where: { organizationId, status: 'SUCCEEDED', lease: { unit: { propertyId, property } } },
    }),
    client.expense.aggregate({
      _min: { occurredOn: true },
      where: { organizationId, propertyId, property },
    }),
  ]);
  const dates = [payment._min.paidAt, expense._min.occurredOn].filter((d): d is Date => !!d);
  if (!dates.length) return null;
  const first = new Date(Math.min(...dates.map((d) => d.getTime())));
  return new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), 1));
}

export type PeriodParams = { period?: string | null; from?: string | null; to?: string | null };

/** Resolves the `period`, `from` and `to` URL params into a reporting period. */
export async function resolveReturnsPeriod(
  organizationId: string,
  params: PeriodParams,
  now: Date,
  propertyId?: string,
  client: PrismaClient = db,
): Promise<ResolvedPeriod> {
  const key = periodKeyFrom(params.period);
  const earliest = key === 'ALL' ? await loadEarliestActivity(organizationId, propertyId, client) : null;
  return resolvePeriod(key, now, { from: params.from, to: params.to, earliest });
}

export type ReturnsOverview = {
  period: ResolvedPeriod;
  properties: PropertyReturns[];
  portfolio: (PropertyReturns & { propertyName: 'Portfolio' }) | null;
  /** Chart series: one point per month, or per quarter for ranges beyond two years. */
  monthly: MonthlyPoint[];
  yearly: YearlyPoint[];
  expenseBreakdown: { category: ExpenseCategoryValue; label: string; amountCents: number }[];
  totalUnits: number;
  occupiedUnits: number;
};

/**
 * Loads the returns overview for one organization and period. Archived
 * properties are in none of its figures. Income is the rent ledger: SUCCEEDED
 * payments whose paidAt falls in the period, without what went to a deposit,
 * attributed to a property through lease -> unit. Costs are the Expense rows in
 * the period, and debt service is what fell due on the property's mortgages in
 * it. Scheduled rent takes the active leases for the length of the period. The
 * yearly rates of a property count from its first rent or cost on.
 */
export async function loadReturnsOverview(
  organizationId: string,
  period: ResolvedPeriod,
  client: PrismaClient = db,
  now = new Date(),
): Promise<ReturnsOverview> {
  const properties = await client.property.findMany({
    where: { organizationId, archivedAt: null },
    include: { units: { select: { id: true, status: true } } },
    orderBy: { name: 'asc' },
  });

  const [incomeRows, expenseRows, mortgages, first] = await Promise.all([
    aggregateIncome(client, organizationId, period),
    aggregateExpenses(client, organizationId, period),
    listMortgages(organizationId, undefined, client),
    firstRecords(client, organizationId),
  ]);
  const loans = await loansByMonth(organizationId, mortgages, now, client);

  const leases = await client.lease.findMany({
    where: { organizationId, status: 'ACTIVE' },
    select: {
      monthlyRent: true,
      startDate: true,
      endDate: true,
      term: true,
      unitId: true,
      unit: { select: { propertyId: true } },
    },
  });

  const incomeByProperty = new Map<string, number>();
  const monthlyIncome = new Map<string, number>();
  for (const row of incomeRows) {
    incomeByProperty.set(row.propertyId, (incomeByProperty.get(row.propertyId) ?? 0) + row.cents);
    monthlyIncome.set(row.month, (monthlyIncome.get(row.month) ?? 0) + row.cents);
  }

  const expensesByProperty = new Map<string, number>();
  const monthlyExpenses = new Map<string, number>();
  const expensesByCategory = new Map<ExpenseCategoryValue, number>();
  for (const row of expenseRows) {
    expensesByProperty.set(row.propertyId, (expensesByProperty.get(row.propertyId) ?? 0) + row.cents);
    monthlyExpenses.set(row.month, (monthlyExpenses.get(row.month) ?? 0) + row.cents);
    expensesByCategory.set(row.category, (expensesByCategory.get(row.category) ?? 0) + row.cents);
  }

  const scheduledByProperty = new Map<string, number>();
  for (const lease of currentPerHome(leases)) {
    const propertyId = lease.unit.propertyId;
    scheduledByProperty.set(
      propertyId,
      (scheduledByProperty.get(propertyId) ?? 0) + toCents(lease.monthlyRent) * period.months,
    );
  }

  const months = monthsIn(period);
  const rows: PropertyReturns[] = properties.map((property) => {
    const occupied = property.units.filter((u) => u.status === 'OCCUPIED').length;
    const metrics = computeReturns({
      incomeCents: incomeByProperty.get(property.id) ?? 0,
      expensesCents: expensesByProperty.get(property.id) ?? 0,
      ...recordedIn(months, first.get(property.id), loans.get(property.id)),
      ...purchaseOf(property),
      mortgaged: loans.has(property.id),
      scheduledRentCents: scheduledByProperty.get(property.id) ?? 0,
    });
    return {
      propertyId: property.id,
      propertyName: property.name,
      units: property.units.length,
      occupied,
      metrics,
    };
  });

  const totalUnits = rows.reduce((t, r) => t + r.units, 0);
  const occupiedUnits = rows.reduce((t, r) => t + r.occupied, 0);

  return {
    period,
    properties: rows,
    portfolio: {
      propertyId: 'portfolio',
      propertyName: 'Portfolio',
      units: totalUnits,
      occupied: occupiedUnits,
      metrics: portfolioReturns(rows.map((row) => row.metrics)),
    },
    monthly: bucketSeries(period, monthlyIncome, monthlyExpenses),
    yearly: yearlyTotals(monthlyIncome, monthlyExpenses, period),
    expenseBreakdown: [...expensesByCategory.entries()]
      .map(([category, amountCents]) => ({
        category,
        label: EXPENSE_CATEGORY_LABELS[category],
        amountCents,
      }))
      .sort((a, b) => b.amountCents - a.amountCents),
    totalUnits,
    occupiedUnits,
  };
}
