import type { PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { EXPENSE_CATEGORY_LABELS, isOperating } from '@/lib/expenses/core';
import { INCOME_CATEGORY_LABELS, type IncomeCategoryValue } from '@/lib/income/core';
import { toCents, type Cents } from '@/lib/ledger/core';
import { depositsIn } from '@/lib/ledger/deposits';
import { enterDueMoney } from '@/lib/money/due';
import { mortgageRow } from '@/lib/mortgages/service';
import { formatAddress } from '@/lib/properties/format';
import { aggregateExpenses, aggregateIncome, EVER } from '@/lib/returns/queries';
import type { Part, TaxBooks, Taxes } from './core';

const isoDay = (date: Date | null) => date?.toISOString().slice(0, 10) ?? null;
const yearOf = ({ month }: { month: string }) => month.slice(0, 4);

/** What there is under each key, added up. */
function sums<Row extends { cents: Cents }>(rows: readonly Row[], key: (row: Row) => string) {
  const all: Record<string, Cents> = {};
  for (const row of rows) all[key(row)] = (all[key(row)] ?? 0) + row.cents;
  return all;
}

type PartRow = Part & { propertyId: string; year: string };

/** The parts of each year. */
const byYear = (rows: readonly PartRow[] = []) =>
  Object.fromEntries(
    [...Map.groupBy(rows, ({ year }) => year)].map(([year, parts]) => [
      year,
      parts.map(({ name, cents }) => ({ name, cents })),
    ]),
  );

/** Everything a tax return needs, of every property and year: also of those that are archived by now. */
export async function loadTaxes(
  organizationId: string,
  now = new Date(),
  client: PrismaClient = db,
): Promise<Taxes> {
  await enterDueMoney({ organizationId, client, now });
  const homes = { archived: true };
  const [properties, rents, income, costs, others] = await Promise.all([
    client.property.findMany({
      where: { organizationId },
      select: {
        id: true,
        name: true,
        street: true,
        city: true,
        state: true,
        postalCode: true,
        archivedAt: true,
        buildingValue: true,
        rentedSince: true,
        mortgages: {
          include: { interest: { select: { year: true, amount: true } } },
          orderBy: [{ firstPaymentOn: { sort: 'desc', nulls: 'last' } }, { id: 'asc' }],
        },
      },
      orderBy: [{ archivedAt: { sort: 'desc', nulls: 'first' } }, { name: 'asc' }, { id: 'asc' }],
    }),
    depositsIn(organizationId, client, now)
      .then((held) => aggregateIncome(client, organizationId, EVER, held, homes))
      // A month in which nothing but a deposit came in.
      .then((rows) => rows.filter(({ cents }) => cents)),
    otherIncome(organizationId, client),
    aggregateExpenses(client, organizationId, EVER, homes),
    otherCosts(organizationId, client),
  ]);
  const rentOf = Map.groupBy(rents, ({ propertyId }) => propertyId);
  const incomeOf = Map.groupBy(income, ({ propertyId }) => propertyId);
  const costsOf = Map.groupBy(costs, ({ propertyId }) => propertyId);
  const othersOf = Map.groupBy(others, ({ propertyId }) => propertyId);
  const today = isoDay(now)!;
  const years = [
    ...[...rents, ...costs.filter(({ category }) => isOperating(category))].map(yearOf),
    ...income.map(({ year }) => year),
  ];
  return {
    today,
    first: [today.slice(0, 4), ...years].sort()[0],
    books: properties.map((property): TaxBooks => {
      const spent = costsOf.get(property.id) ?? [];
      return {
        id: property.id,
        name: property.name,
        address: formatAddress(property),
        archivedOn: isoDay(property.archivedAt),
        rent: sums(rentOf.get(property.id) ?? [], yearOf),
        otherIncome: byYear(incomeOf.get(property.id)),
        costs: Object.fromEntries(
          [...Map.groupBy(spent, yearOf)].map(([year, rows]) => [
            year,
            sums(rows, ({ category }) => category),
          ]),
        ),
        other: byYear(othersOf.get(property.id)),
        improvements: sums(
          spent.filter(({ category }) => category === 'IMPROVEMENTS'),
          ({ month }) => month,
        ),
        loans: property.mortgages.map(({ interest, ...mortgage }) => {
          const { id, lender, monthlyCents, amountCents, rate, ...days } = mortgageRow(mortgage);
          return {
            id,
            lender,
            monthlyCents,
            amountCents,
            rate,
            firstPaymentOn: isoDay(days.firstPaymentOn),
            lastPaymentOn: isoDay(days.lastPaymentOn),
            interest: Object.fromEntries(
              interest.map(({ year, amount }) => [year, toCents(amount)]),
            ),
          };
        }),
        buildingCents: property.buildingValue && toCents(property.buildingValue),
        rentedSince: isoDay(property.rentedSince),
      };
    }),
  };
}

/** What came in besides the rent: by kind, and what is of no kind by what it was for. */
async function otherIncome(organizationId: string, client: PrismaClient): Promise<PartRow[]> {
  const rows = await client.$queryRaw<
    (Omit<PartRow, 'name' | 'cents'> & {
      category: IncomeCategoryValue;
      about: string | null;
      cents: bigint;
    })[]
  >`
    SELECT "propertyId", to_char("receivedOn", 'YYYY') AS year, category::text AS category,
           CASE category WHEN 'OTHER' THEN COALESCE(description, payer) END AS about,
           (SUM(amount) * 100)::bigint AS cents
    FROM "OtherIncome"
    WHERE "organizationId" = ${organizationId}
    GROUP BY 1, 2, 3, 4
    ORDER BY 3, 4`;
  return rows.map(({ propertyId, year, category, about, cents }) => ({
    propertyId,
    year,
    name: about ?? INCOME_CATEGORY_LABELS[category],
    cents: Number(cents),
  }));
}

/** What the other costs were for: the form wants a list of them. */
async function otherCosts(organizationId: string, client: PrismaClient): Promise<PartRow[]> {
  const rows = await client.$queryRaw<(Omit<PartRow, 'cents'> & { cents: bigint })[]>`
    SELECT "propertyId", to_char("occurredOn", 'YYYY') AS year,
           COALESCE(description, vendor, ${EXPENSE_CATEGORY_LABELS.OTHER}) AS name,
           (SUM(amount) * 100)::bigint AS cents
    FROM "Expense"
    WHERE "organizationId" = ${organizationId} AND category = 'OTHER'
    GROUP BY 1, 2, 3
    ORDER BY 3`;
  return rows.map((row) => ({ ...row, cents: Number(row.cents) }));
}
