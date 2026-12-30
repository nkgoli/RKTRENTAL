import type { PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { EXPENSE_CATEGORY_LABELS, type ExpenseCategoryValue } from '@/lib/expenses/core';
import { listRepeating, returningCosts } from '@/lib/expenses/repeats';
import { INCOME_CATEGORY_LABELS, type IncomeCategoryValue } from '@/lib/income/core';
import { listRepeatingIncome, returningIncome } from '@/lib/income/repeats';
import { monthKey, toCents } from '@/lib/ledger/core';
import { depositsIn } from '@/lib/ledger/deposits';
import { currentLease } from '@/lib/leases/current';
import { listMortgages, loansByMonth } from '@/lib/mortgages/service';
import { aheadOf, rentAhead } from '@/lib/returns/ahead';
import { monthBucket, monthsIn, type ResolvedPeriod } from '@/lib/returns/period';
import { purchaseOf } from '@/lib/returns/purchase';
import { costsUntil, firstRecords } from '@/lib/returns/queries';
import { byKind, isNew } from '@/lib/returns/year';
import { standingAfter, worthOver } from '@/lib/worth/core';
import { listValues } from '@/lib/worth/service';
import type { WorthView } from '@/lib/worth/view';
import { computeScopedReturns, type ScopedReturns } from './scoped';

export type PropertyWorkspaceReturns = {
  property: ScopedReturns;
  /** The property in the report on all of them, where the rent of archived homes counts as well. */
  report: ScopedReturns;
  units: ScopedReturns[];
  worth: WorthView;
  unitFacts: {
    id: string;
    number: string;
    status: string;
    bedrooms: number | null;
    bathrooms: number | null;
    squareFeet: number | null;
    currentRent: number | null;
    listedRent: number | null;
    marketRent: number | null;
    leaseStartDate: Date | null;
    leaseEndDate: Date | null;
    tenantName: string | null;
  }[];
};

/** One of its homes, or all of the property. */
const placeOf = (of: { propertyId: string; unitId: string | null }) => of.unitId ?? of.propertyId;

const isoDay = (date: Date) => date.toISOString().slice(0, 10);
const monthStart = (month: string) =>
  new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1, 1));

/** One kind of cost or other income of a month. */
type Row<Kind> = { unitId: string | null; category: Kind; month: string; cents: bigint };
const inCents = <Kind>(rows: Row<Kind>[]) =>
  rows.map((row) => ({ ...row, cents: Number(row.cents) }));

/** Loads property and unit returns using the portfolio's existing income/expense sources. */
export async function loadPropertyWorkspaceReturns(
  organizationId: string,
  propertyId: string,
  period: ResolvedPeriod,
  client: PrismaClient = db,
  now = new Date(),
): Promise<PropertyWorkspaceReturns | null> {
  const property = await client.property.findFirst({
    where: { id: propertyId, organizationId },
    select: {
      purchasePrice: true,
      downPayment: true,
      loanAmount: true,
      roiInputs: true,
      units: {
        orderBy: { number: 'asc' },
        select: {
          id: true,
          number: true,
          status: true,
          listedRent: true,
          marketRent: true,
          bedrooms: true,
          bathrooms: true,
          squareFeet: true,
          leases: {
            where: { status: 'ACTIVE' },
            select: {
              unitId: true,
              monthlyRent: true,
              rentDueDay: true,
              rentSteps: true,
              rentExtras: true,
              startDate: true,
              endDate: true,
              term: true,
              tenants: { orderBy: { isPrimary: 'desc' }, select: { tenant: { select: { name: true } } } },
            },
          },
        },
      },
    },
  });
  if (!property) return null;
  const held = await depositsIn(organizationId, client, now);

  // Settled rent per unit and month, and expenses and other income per unit, category
  // and month, summed in SQL so the row count is bounded by units x months.
  const month = monthKey(now);
  const until = isoDay(costsUntil(period, now));
  const [payments, expenses, income, mortgages, values, first, ...back] = await Promise.all([
    client.$queryRaw<{ unitId: string; month: string; cents: bigint }[]>`
      SELECT l."unitId" AS "unitId",
             to_char(date_trunc('month', p."paidAt"), 'YYYY-MM') AS month,
             (SUM(p.amount - COALESCE(held.amount, 0)) * 100)::bigint AS cents
      FROM "Payment" p
      LEFT JOIN (${held}) held ON held."paymentId" = p.id
      JOIN "Lease" l ON l.id = p."leaseId" AND l."organizationId" = p."organizationId"
      JOIN "Unit" u ON u.id = l."unitId" AND u."organizationId" = l."organizationId"
      WHERE p."organizationId" = ${organizationId}
        AND u."propertyId" = ${propertyId}
        AND p.status = 'SUCCEEDED'
        AND p."paidAt" >= ${isoDay(period.start)}::timestamp
        AND p."paidAt" < ${isoDay(period.end)}::timestamp
      GROUP BY 1, 2`,
    client.$queryRaw<Row<ExpenseCategoryValue>[]>`
      SELECT e."unitId" AS "unitId",
             e.category::text AS category,
             to_char(date_trunc('month', e."occurredOn"), 'YYYY-MM') AS month,
             (SUM(e.amount) * 100)::bigint AS cents
      FROM "Expense" e
      WHERE e."organizationId" = ${organizationId}
        AND e."propertyId" = ${propertyId}
        AND e."occurredOn" >= ${isoDay(period.start)}::date
        AND e."occurredOn" < ${until}::date
      GROUP BY 1, 2, 3`,
    client.$queryRaw<Row<IncomeCategoryValue>[]>`
      SELECT i."unitId" AS "unitId",
             i.category::text AS category,
             to_char(date_trunc('month', i."receivedOn"), 'YYYY-MM') AS month,
             (SUM(i.amount) * 100)::bigint AS cents
      FROM "OtherIncome" i
      WHERE i."organizationId" = ${organizationId}
        AND i."propertyId" = ${propertyId}
        AND i."receivedOn" >= ${isoDay(period.start)}::date
        AND i."receivedOn" < ${until}::date
      GROUP BY 1, 2, 3`,
    listMortgages(organizationId, propertyId, client),
    listValues(organizationId, propertyId, client),
    firstRecords(client, organizationId, held, propertyId),
    listRepeating(organizationId, { propertyId }, client).then((costs) =>
      returningCosts(organizationId, costs, month, client, placeOf),
    ),
    listRepeatingIncome(organizationId, { propertyId }, client).then((rows) =>
      returningIncome(organizationId, rows, month, client, placeOf),
    ),
  ]);
  const [costsBack, incomeBack] = back;
  const loans = await loansByMonth(organizationId, mortgages, now, client);

  const last = monthBucket(new Date(period.end.getTime() - 1));
  const at = ({ unitId }: { unitId: string | null }) => placeOf({ propertyId, unitId });
  const spent = inCents(expenses);
  const spentOn = Map.groupBy(spent, at);
  const received = inCents(income);
  const receivedFrom = Map.groupBy(received, at);
  const ahead = isNew(first.get(propertyId), month)
    ? aheadOf(
        property,
        property.units.flatMap((unit) => unit.leases),
        mortgages,
        month,
        { returning: costsBack.get(propertyId), returningIncome: incomeBack.get(propertyId) },
      )
    : undefined;
  const leases = new Map(property.units.map((unit) => [unit.id, currentLease(unit.leases, now)]));
  const units = property.units.map((unit) => ({
    id: unit.id,
    number: unit.number,
    status: unit.status,
    monthlyRentCents: toCents(leases.get(unit.id)?.monthlyRent ?? 0),
    listedRentCents: unit.listedRent == null ? null : toCents(unit.listedRent),
    rentAhead: ahead && rentAhead(unit.leases, month),
    costs: byKind(spentOn.get(unit.id) ?? []),
    returning: costsBack.get(unit.id),
    otherIncome: byKind(receivedFrom.get(unit.id) ?? []),
    returningIncome: incomeBack.get(unit.id),
  }));
  const unitFacts = property.units.map((unit) => ({
    id: unit.id,
    number: unit.number,
    status: unit.status,
    bedrooms: unit.bedrooms,
    bathrooms: unit.bathrooms == null ? null : Number(unit.bathrooms),
    squareFeet: unit.squareFeet,
    currentRent: Number(leases.get(unit.id)?.monthlyRent ?? 0) || null,
    listedRent: unit.listedRent == null ? null : Number(unit.listedRent),
    marketRent: unit.marketRent == null ? null : Number(unit.marketRent),
    leaseStartDate: leases.get(unit.id)?.startDate ?? null,
    leaseEndDate: leases.get(unit.id)?.endDate ?? null,
    tenantName: leases.get(unit.id)?.tenants[0]?.tenant.name ?? null,
  }));
  const worth = { values, purchase: purchaseOf(property) };
  const input = {
    property: {
      ...worth.purchase,
      ...worthOver(worth, monthsIn(period), month),
      mortgaged: loans.has(propertyId),
      loans: loans.get(propertyId),
      first: first.get(propertyId),
      ahead,
      costs: byKind(spentOn.get(propertyId) ?? []),
      otherIncome: byKind(receivedFrom.get(propertyId) ?? []),
    },
    units,
    payments: payments.map((row) => ({
      unitId: row.unitId,
      amountCents: Number(row.cents),
      paidAt: monthStart(row.month),
    })),
    otherIncome: received
      .filter((row) => row.month <= last)
      .map((row) => ({
        unitId: row.unitId,
        category: row.category,
        label: INCOME_CATEGORY_LABELS[row.category],
        amountCents: row.cents,
        receivedOn: monthStart(row.month),
      })),
    expenses: spent
      .filter((row) => row.month <= last)
      .map((row) => ({
        unitId: row.unitId,
        category: row.category,
        label: EXPENSE_CATEGORY_LABELS[row.category],
        amountCents: row.cents,
        occurredOn: monthStart(row.month),
      })),
    period,
  };

  const summaries = units.map((unit) => computeScopedReturns({ ...input, unitId: unit.id }));
  return {
    property: computeScopedReturns(input),
    report: computeScopedReturns({ ...input, archived: true }),
    units: summaries,
    worth: { ...worth, standing: standingAfter(worth, mortgages, period, now) },
    unitFacts,
  };
}
