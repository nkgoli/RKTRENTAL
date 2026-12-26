import type { PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { EXPENSE_CATEGORY_LABELS, isOperating } from '@/lib/expenses/core';
import { enterDueCosts } from '@/lib/expenses/repeats';
import { toCents, type Cents } from '@/lib/ledger/core';
import { depositsIn } from '@/lib/ledger/deposits';
import { mortgageRow } from '@/lib/mortgages/service';
import { formatAddress } from '@/lib/properties/format';
import { aggregateExpenses, aggregateIncome, EVER } from '@/lib/returns/queries';
import type { TaxBooks, Taxes } from './core';

const isoDay = (date: Date | null) => date?.toISOString().slice(0, 10) ?? null;
const yearOf = ({ month }: { month: string }) => month.slice(0, 4);

/** What there is under each key, added up. */
function sums<Row extends { cents: Cents }>(rows: readonly Row[], key: (row: Row) => string) {
  const all: Record<string, Cents> = {};
  for (const row of rows) all[key(row)] = (all[key(row)] ?? 0) + row.cents;
  return all;
}

/** Everything a tax return needs, of every property and year: also of those that are archived by now. */
export async function loadTaxes(
  organizationId: string,
  now = new Date(),
  client: PrismaClient = db,
): Promise<Taxes> {
  await enterDueCosts({ organizationId, client, now });
  const homes = { archived: true };
  const [properties, rents, costs, others] = await Promise.all([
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
    aggregateExpenses(client, organizationId, EVER, homes),
    otherCosts(organizationId, client),
  ]);
  const rentOf = Map.groupBy(rents, ({ propertyId }) => propertyId);
  const costsOf = Map.groupBy(costs, ({ propertyId }) => propertyId);
  const othersOf = Map.groupBy(others, ({ propertyId }) => propertyId);
  const today = isoDay(now)!;
  const years = [...rents, ...costs.filter(({ category }) => isOperating(category))].map(yearOf);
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
        costs: Object.fromEntries(
          [...Map.groupBy(spent, yearOf)].map(([year, rows]) => [
            year,
            sums(rows, ({ category }) => category),
          ]),
        ),
        other: Object.fromEntries(
          [...Map.groupBy(othersOf.get(property.id) ?? [], ({ year }) => year)].map(
            ([year, rows]) => [year, rows.map(({ name, cents }) => ({ name, cents }))],
          ),
        ),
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

type OtherRow = { propertyId: string; year: string; name: string; cents: number };

/** What the other costs were for: the form wants a list of them. */
async function otherCosts(organizationId: string, client: PrismaClient): Promise<OtherRow[]> {
  const rows = await client.$queryRaw<(Omit<OtherRow, 'cents'> & { cents: bigint })[]>`
    SELECT "propertyId", to_char("occurredOn", 'YYYY') AS year,
           COALESCE(description, vendor, ${EXPENSE_CATEGORY_LABELS.OTHER}) AS name,
           (SUM(amount) * 100)::bigint AS cents
    FROM "Expense"
    WHERE "organizationId" = ${organizationId} AND category = 'OTHER'
    GROUP BY 1, 2, 3
    ORDER BY SUM(amount) DESC, 3`;
  return rows.map((row) => ({ ...row, cents: Number(row.cents) }));
}
