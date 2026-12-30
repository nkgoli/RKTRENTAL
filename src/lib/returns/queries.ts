import { Prisma, type PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import {
  EXPENSE_CATEGORY_LABELS,
  isOperating,
  type ExpenseCategoryValue,
} from '@/lib/expenses/core';
import { INCOME_CATEGORY_LABELS, type IncomeCategoryValue } from '@/lib/income/core';
import { listRepeatingIncome, returningIncome } from '@/lib/income/repeats';
import { addMonths, monthKey, monthStart, toCents } from '@/lib/ledger/core';
import { depositsIn } from '@/lib/ledger/deposits';
import { cameIn } from '@/lib/ledger/held-deposit';
import { currentPerHome } from '@/lib/leases/current';
import { listRepeating, returningCosts } from '@/lib/expenses/repeats';
import { listMortgages, loansByMonth } from '@/lib/mortgages/service';
import { standingAfter, standingTogether, worthOver, type Standing } from '@/lib/worth/core';
import { listValues } from '@/lib/worth/service';
import type { WorthView } from '@/lib/worth/view';
import { aheadOf } from './ahead';
import { purchaseOf } from './purchase';
import { computeReturns, portfolioReturns, type ReturnsMetrics } from './core';
import {
  bucketSeries,
  monthsIn,
  periodKeyFrom,
  resolvePeriod,
  yearlyTotals,
  type ResolvedPeriod,
  type YearlyPoint,
} from './period';
import { byKind, byMonth, isNew, ratesOver } from './year';

export type PropertyReturns = {
  propertyId: string;
  propertyName: string;
  units: number;
  occupied: number;
  metrics: ReturnsMetrics;
  worth: WorthView;
};

export type MonthlyPoint = { month: string; incomeCents: number; expensesCents: number };

const isoDay = (date: Date) => date.toISOString().slice(0, 10);

type Range = Pick<ResolvedPeriod, 'start' | 'end'>;
/** Since the first record, and also what is dated ahead. */
export const EVER: Range = { start: new Date('1900-01-01'), end: new Date('9999-01-01') };
type IncomeRow = { propertyId: string; month: string; cents: number };
type OtherIncomeRow = IncomeRow & { category: IncomeCategoryValue };
type ExpenseRow = IncomeRow & { category: ExpenseCategoryValue };

/** Homes that are archived are left out, unless a sum of an earlier time is asked for. */
type Homes = { archived?: boolean };
const among = ({ archived }: Homes) => (archived ? Prisma.empty : Prisma.sql`AND home."archivedAt" IS NULL`);

/**
 * Settled rent per property and month, summed in SQL (never row by row in
 * JS): a few hundred rows come back however many payments the ledger holds.
 * `held` is what of them went to deposits (`depositsIn`).
 */
export async function aggregateIncome(
  client: PrismaClient,
  organizationId: string,
  period: Range,
  held: Prisma.Sql,
  homes: Homes = {},
): Promise<IncomeRow[]> {
  const rows = await client.$queryRaw<{ propertyId: string; month: string; cents: bigint }[]>`
    SELECT u."propertyId" AS "propertyId",
           to_char(date_trunc('month', p."paidAt"), 'YYYY-MM') AS month,
           (SUM(p.amount - COALESCE(held.amount, 0)) * 100)::bigint AS cents
    FROM "Payment" p
    LEFT JOIN (${held}) held ON held."paymentId" = p.id
    JOIN "Lease" l ON l.id = p."leaseId" AND l."organizationId" = p."organizationId"
    JOIN "Unit" u ON u.id = l."unitId" AND u."organizationId" = l."organizationId"
    JOIN "Property" home ON home.id = u."propertyId" ${among(homes)}
    WHERE p."organizationId" = ${organizationId}
      AND p.status = 'SUCCEEDED'
      AND p."paidAt" >= ${isoDay(period.start)}::timestamp
      AND p."paidAt" < ${isoDay(period.end)}::timestamp
    GROUP BY 1, 2`;
  return rows.map((row) => ({ ...row, cents: Number(row.cents) }));
}

/** The same for what came in besides the rent, by category. */
export async function aggregateOtherIncome(
  client: PrismaClient,
  organizationId: string,
  period: Range,
  homes: Homes = {},
): Promise<OtherIncomeRow[]> {
  const rows = await client.$queryRaw<(Omit<OtherIncomeRow, 'cents'> & { cents: bigint })[]>`
    SELECT i."propertyId" AS "propertyId",
           i.category::text AS category,
           to_char(date_trunc('month', i."receivedOn"), 'YYYY-MM') AS month,
           (SUM(i.amount) * 100)::bigint AS cents
    FROM "OtherIncome" i
    JOIN "Property" home ON home.id = i."propertyId" ${among(homes)}
    WHERE i."organizationId" = ${organizationId}
      AND i."receivedOn" >= ${isoDay(period.start)}::date
      AND i."receivedOn" < ${isoDay(period.end)}::date
    GROUP BY 1, 2, 3`;
  return rows.map((row) => ({ ...row, cents: Number(row.cents) }));
}

/** The same for what was spent, by category. */
export async function aggregateExpenses(
  client: PrismaClient,
  organizationId: string,
  period: Range,
  homes: Homes = {},
): Promise<ExpenseRow[]> {
  const rows = await client.$queryRaw<
    { propertyId: string; category: ExpenseCategoryValue; month: string; cents: bigint }[]
  >`
    SELECT e."propertyId" AS "propertyId",
           e.category::text AS category,
           to_char(date_trunc('month', e."occurredOn"), 'YYYY-MM') AS month,
           (SUM(e.amount) * 100)::bigint AS cents
    FROM "Expense" e
    JOIN "Property" home ON home.id = e."propertyId" ${among(homes)}
    WHERE e."organizationId" = ${organizationId}
      AND e."occurredOn" >= ${isoDay(period.start)}::date
      AND e."occurredOn" < ${isoDay(period.end)}::date
    GROUP BY 1, 2, 3`;
  return rows.map((row) => ({ ...row, cents: Number(row.cents) }));
}

/**
 * The month (YYYY-MM) of the first rent, other income or cost of every property that has any, or of
 * one of them: its yearly rates count from there. A deposit is no rent, and may be paid long before;
 * so may what is done to a home before anybody moves in.
 */
export async function firstRecords(
  client: PrismaClient,
  organizationId: string,
  held: Prisma.Sql,
  propertyId: string | null = null,
): Promise<Map<string, string>> {
  const rows = await client.$queryRaw<{ propertyId: string; month: string }[]>`
    SELECT "propertyId", to_char(MIN(day), 'YYYY-MM') AS month
    FROM (
      SELECT u."propertyId", p."paidAt" AS day
      FROM "Payment" p
      LEFT JOIN (${held}) held ON held."paymentId" = p.id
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
        AND e.category <> 'IMPROVEMENTS'
      UNION ALL
      SELECT i."propertyId", i."receivedOn"
      FROM "OtherIncome" i
      WHERE i."organizationId" = ${organizationId} AND i.amount <> 0
    ) record
    WHERE ${propertyId}::text IS NULL OR "propertyId" = ${propertyId}
    GROUP BY 1`;
  return new Map(rows.map((row) => [row.propertyId, row.month]));
}

/** Every active lease, with the rent it brings and for how long. */
export const listActiveLeases = (client: PrismaClient, organizationId: string) =>
  client.lease.findMany({
    where: { organizationId, status: 'ACTIVE' },
    select: {
      monthlyRent: true,
      rentDueDay: true,
      rentSteps: true,
      rentExtras: true,
      startDate: true,
      endDate: true,
      term: true,
      unitId: true,
      unit: { select: { propertyId: true } },
    },
  });

/**
 * Until when costs and other income are looked for: one that is dated ahead doesn't belong to a period
 * that ends with this month, but to the year that a new property is estimated for.
 */
export const costsUntil = (period: Range, now: Date): Date =>
  period.end > monthStart(monthKey(now)) ? monthStart(addMonths(monthKey(now), 12)) : period.end;

/**
 * Month of the oldest settled payment, other income or expense, for the "All" range: of one
 * property when given, or of all that aren't archived. Three index-backed MIN aggregates.
 */
export async function loadEarliestActivity(
  organizationId: string,
  propertyId?: string,
  client: PrismaClient = db,
): Promise<Date | null> {
  const property = propertyId ? undefined : { archivedAt: null };
  const [payment, expense, other] = await Promise.all([
    client.payment.aggregate({
      _min: { paidAt: true },
      where: {
        organizationId,
        status: 'SUCCEEDED',
        lease: { unit: { propertyId, property } },
        ...cameIn,
      },
    }),
    client.expense.aggregate({
      _min: { occurredOn: true },
      where: { organizationId, propertyId, property },
    }),
    client.otherIncome.aggregate({
      _min: { receivedOn: true },
      where: { organizationId, propertyId, property },
    }),
  ]);
  const dates = [payment._min.paidAt, expense._min.occurredOn, other._min.receivedOn].filter(
    (d): d is Date => !!d,
  );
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
  portfolio:
    | (Omit<PropertyReturns, 'worth'> & {
        propertyName: 'Portfolio';
        /** Of all that is known. */
        worth: { standing: Standing & { known: number } };
      })
    | null;
  /** Chart series: one point per month, or per quarter for ranges beyond two years. */
  monthly: MonthlyPoint[];
  yearly: YearlyPoint[];
  expenseBreakdown: { category: ExpenseCategoryValue; label: string; amountCents: number }[];
  /** What came in besides the rent. */
  otherIncome: { category: IncomeCategoryValue; label: string; amountCents: number }[];
  totalUnits: number;
  occupiedUnits: number;
};

/**
 * Loads the returns overview for one organization and period. Archived
 * properties are in none of its figures. Income is the rent ledger: SUCCEEDED
 * payments whose paidAt falls in the period, without what went to a deposit,
 * attributed to a property through lease -> unit; and the OtherIncome rows in
 * the period. Costs are the Expense rows in
 * the period, with improvements for themselves, and debt service is what fell
 * due on the property's mortgages in it. Scheduled rent takes the active leases for the length of the period. The
 * yearly rates of a property count from its first rent, other income or cost on,
 * and as long as that is less than a year ago, the rest of the year is estimated.
 * They go by what it was worth at the end of the period.
 */
export async function loadReturnsOverview(
  organizationId: string,
  period: ResolvedPeriod,
  client: PrismaClient = db,
  now = new Date(),
): Promise<ReturnsOverview> {
  const [properties, held] = await Promise.all([
    client.property.findMany({
      where: { organizationId, archivedAt: null },
      include: { units: { select: { id: true, status: true } } },
      orderBy: { name: 'asc' },
    }),
    depositsIn(organizationId, client, now),
  ]);

  const month = monthKey(now);
  const known = { start: period.start, end: costsUntil(period, now) };
  const [rents, everyIncome, everyCost, mortgages, values, first, leases, costsBack, incomeBack] =
    await Promise.all([
      aggregateIncome(client, organizationId, period, held),
      aggregateOtherIncome(client, organizationId, known),
      aggregateExpenses(client, organizationId, known),
      listMortgages(organizationId, undefined, client),
      listValues(organizationId, undefined, client),
      firstRecords(client, organizationId, held),
      listActiveLeases(client, organizationId),
      listRepeating(organizationId, {}, client).then((costs) =>
        returningCosts(organizationId, costs, month, client),
      ),
      listRepeatingIncome(organizationId, {}, client).then((income) =>
        returningIncome(organizationId, income, month, client),
      ),
    ]);
  const loans = await loansByMonth(organizationId, mortgages, now, client);
  const months = monthsIn(period);
  const inPeriod = (row: { month: string }) => row.month <= months[months.length - 1];
  const expenseRows = everyCost.filter(inPeriod);
  const otherRows = everyIncome.filter(inPeriod);

  const incomeByProperty = new Map<string, number>();
  const monthlyIncome = new Map<string, number>();
  for (const row of [...rents, ...otherRows]) {
    incomeByProperty.set(row.propertyId, (incomeByProperty.get(row.propertyId) ?? 0) + row.cents);
    monthlyIncome.set(row.month, (monthlyIncome.get(row.month) ?? 0) + row.cents);
  }
  const incomeByCategory = new Map<IncomeCategoryValue, number>();
  for (const { category, cents } of otherRows)
    incomeByCategory.set(category, (incomeByCategory.get(category) ?? 0) + cents);

  const expensesByProperty = new Map<string, number>();
  const improvementsByProperty = new Map<string, number>();
  const monthlyExpenses = new Map<string, number>();
  const expensesByCategory = new Map<ExpenseCategoryValue, number>();
  for (const row of expenseRows) {
    expensesByCategory.set(row.category, (expensesByCategory.get(row.category) ?? 0) + row.cents);
    const operating = isOperating(row.category);
    const byProperty = operating ? expensesByProperty : improvementsByProperty;
    byProperty.set(row.propertyId, (byProperty.get(row.propertyId) ?? 0) + row.cents);
    if (operating) monthlyExpenses.set(row.month, (monthlyExpenses.get(row.month) ?? 0) + row.cents);
  }

  const scheduledByProperty = new Map<string, number>();
  for (const lease of currentPerHome(leases, now)) {
    const propertyId = lease.unit.propertyId;
    scheduledByProperty.set(
      propertyId,
      (scheduledByProperty.get(propertyId) ?? 0) + toCents(lease.monthlyRent) * period.months,
    );
  }

  const rentOf = Map.groupBy(rents, ({ propertyId }) => propertyId);
  const incomeOf = Map.groupBy(everyIncome, ({ propertyId }) => propertyId);
  const costsOf = Map.groupBy(everyCost, ({ propertyId }) => propertyId);
  const leasesOf = Map.groupBy(leases, ({ unit }) => unit.propertyId);
  const mortgagesOf = Map.groupBy(mortgages, ({ propertyId }) => propertyId);
  const valuesOf = Map.groupBy(values, ({ propertyId }) => propertyId);
  const rows: PropertyReturns[] = properties.map((property) => {
    const { id } = property;
    const occupied = property.units.filter((u) => u.status === 'OCCUPIED').length;
    const worth = { values: valuesOf.get(id) ?? [], purchase: purchaseOf(property) };
    const metrics = computeReturns({
      incomeCents: incomeByProperty.get(id) ?? 0,
      expensesCents: expensesByProperty.get(id) ?? 0,
      improvementsCents: improvementsByProperty.get(id) ?? 0,
      ...ratesOver(months, {
        first: first.get(id),
        rent: byMonth(rentOf.get(id) ?? []),
        otherIncome: byKind(incomeOf.get(id) ?? []),
        costs: byKind(costsOf.get(id) ?? []),
        loans: loans.get(id),
        ahead: isNew(first.get(id), month)
          ? aheadOf(property, leasesOf.get(id) ?? [], mortgagesOf.get(id) ?? [], month, {
              returning: costsBack.get(id),
              returningIncome: incomeBack.get(id),
            })
          : undefined,
      }),
      ...worth.purchase,
      ...worthOver(worth, months, month),
      mortgaged: loans.has(id),
      scheduledRentCents: scheduledByProperty.get(id) ?? 0,
    });
    const standing = standingAfter(worth, mortgagesOf.get(id) ?? [], period, now);
    return {
      propertyId: id,
      propertyName: property.name,
      units: property.units.length,
      occupied,
      metrics,
      worth: { ...worth, standing },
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
      worth: { standing: standingTogether(rows.map((row) => row.worth.standing)) },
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
    otherIncome: [...incomeByCategory.entries()]
      .map(([category, amountCents]) => ({
        category,
        label: INCOME_CATEGORY_LABELS[category],
        amountCents,
      }))
      .sort((a, b) => b.amountCents - a.amountCents),
    totalUnits,
    occupiedUnits,
  };
}
