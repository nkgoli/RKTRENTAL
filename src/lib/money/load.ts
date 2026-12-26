import type { PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { enterDueCosts, listRepeating, returningCosts } from '@/lib/expenses/repeats';
import { repeatingView } from '@/lib/expenses/view';
import { monthKey } from '@/lib/ledger/core';
import { depositsIn } from '@/lib/ledger/deposits';
import { listMortgages, loansByMonth } from '@/lib/mortgages/service';
import { mortgageViews } from '@/lib/mortgages/view';
import { aheadOf } from '@/lib/returns/ahead';
import { purchaseOf } from '@/lib/returns/purchase';
import { aggregateExpenses, aggregateIncome, listActiveLeases } from '@/lib/returns/queries';
import { byKind, byMonth, isNew } from '@/lib/returns/year';
import { firstOf, type Books, type Money } from './books';

/** Since the first record, and also what is dated ahead. */
const EVER = { start: new Date('1900-01-01'), end: new Date('9999-01-01') };

/** The books of every property that isn't archived, added up by month in the database. */
export async function loadMoney(
  organizationId: string,
  now = new Date(),
  client: PrismaClient = db,
): Promise<Money> {
  await enterDueCosts({ organizationId, client, now });
  const [properties, rents, costs, repeating, mortgages, leases] = await Promise.all([
    client.property.findMany({
      where: { organizationId, archivedAt: null },
      select: {
        id: true,
        name: true,
        purchasePrice: true,
        downPayment: true,
        loanAmount: true,
        roiInputs: true,
        _count: { select: { units: true } },
      },
      orderBy: { name: 'asc' },
    }),
    depositsIn(organizationId, client, now).then((held) =>
      aggregateIncome(client, organizationId, EVER, held),
    ),
    aggregateExpenses(client, organizationId, EVER),
    listRepeating(organizationId, undefined, client),
    listMortgages(organizationId, undefined, client),
    listActiveLeases(client, organizationId),
  ]);
  const month = monthKey(now);
  const [loans, returning] = await Promise.all([
    loansByMonth(organizationId, mortgages, now, client),
    returningCosts(organizationId, repeating, month, client),
  ]);
  const rentOf = Map.groupBy(rents, ({ propertyId }) => propertyId);
  const costsOf = Map.groupBy(costs, ({ propertyId }) => propertyId);
  const leasesOf = Map.groupBy(leases, ({ unit }) => unit.propertyId);
  const mortgagesOf = Map.groupBy(mortgages, ({ propertyId }) => propertyId);
  const books = properties.map((property): Books => {
    const { id, name } = property;
    const book: Books = {
      id,
      name,
      homes: property._count.units,
      rent: byMonth(rentOf.get(id) ?? []),
      costs: byKind(costsOf.get(id) ?? []),
      loans: loans.get(id) ?? {},
      purchase: { ...purchaseOf(property), mortgaged: loans.has(id) },
    };
    if (isNew(firstOf(book), month))
      book.ahead = aheadOf(
        property,
        leasesOf.get(id) ?? [],
        mortgagesOf.get(id) ?? [],
        month,
        returning.get(id),
      );
    return book;
  });
  const months = [
    month,
    ...rents.map((row) => row.month),
    ...costs.map((row) => row.month),
    ...[...loans.values()].flatMap((paid) => Object.keys(paid)),
  ].sort();
  return {
    month,
    first: months[0],
    last: months[months.length - 1],
    books,
    repeating: repeating.map(repeatingView),
    loans: mortgageViews(mortgages, properties, now),
  };
}
