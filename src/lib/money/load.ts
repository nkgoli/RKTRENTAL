import type { PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { monthKey } from '@/lib/ledger/core';
import { listMortgages, loansByMonth } from '@/lib/mortgages/service';
import { mortgageViews } from '@/lib/mortgages/view';
import { purchaseOf } from '@/lib/returns/purchase';
import { aggregateExpenses, aggregateIncome } from '@/lib/returns/queries';
import type { Books, Money } from './books';

/** Since the first record, and also what is dated ahead. */
const EVER = { start: new Date('1900-01-01'), end: new Date('9999-01-01') };

/** The books of every property that isn't archived, added up by month in the database. */
export async function loadMoney(
  organizationId: string,
  now = new Date(),
  client: PrismaClient = db,
): Promise<Money> {
  const [properties, rents, costs, mortgages] = await Promise.all([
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
    aggregateIncome(client, organizationId, EVER),
    aggregateExpenses(client, organizationId, EVER),
    listMortgages(organizationId, undefined, client),
  ]);
  const loans = await loansByMonth(organizationId, mortgages, now, client);
  const books = new Map(
    properties.map((property): [string, Books] => [
      property.id,
      {
        id: property.id,
        name: property.name,
        homes: property._count.units,
        rent: {},
        costs: {},
        loans: loans.get(property.id) ?? {},
        purchase: { ...purchaseOf(property), mortgaged: loans.has(property.id) },
      },
    ]),
  );
  // One that was added a moment ago may be in the sums only.
  for (const { propertyId, month, cents } of rents) {
    const book = books.get(propertyId);
    if (book) book.rent[month] = cents;
  }
  for (const { propertyId, category, month, cents } of costs) {
    const book = books.get(propertyId);
    if (book) (book.costs[category] ??= {})[month] = cents;
  }
  const month = monthKey(now);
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
    books: [...books.values()],
    loans: mortgageViews(mortgages, properties, now),
  };
}
