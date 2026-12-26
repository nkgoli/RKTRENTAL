import type { Prisma, PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { addMonths, centsToDecimal, startOfUtcDay, toCents } from '@/lib/ledger/core';
import { byKind, twelveFrom, type Returning } from '@/lib/returns/year';
import {
  ExpenseError,
  type CostInput,
  type ExpenseCategoryValue,
  type RepeatingInput,
} from './core';
import { daysDue, dueInMonths, nextDue, type Interval } from './repeating';

/** A cost that comes back, as long as there are more to come. */
export type RepeatingRow = CostInput & {
  id: string;
  propertyName: string;
  everyMonths: Interval;
  startsOn: Date;
  endsOn: Date | null;
  nextOn: Date;
};

/** Nobody else changes it, or enters it, until this is done. */
const hold = (tx: Prisma.TransactionClient, id: string) =>
  tx.$queryRaw`SELECT id FROM "RepeatingCost" WHERE id = ${id} FOR UPDATE`;

/** Enters a cost for every day it was due and hasn't been entered. Whoever comes second finds nothing. */
export async function enterDue(
  tx: Prisma.TransactionClient,
  id: string,
  today: Date,
): Promise<void> {
  await hold(tx, id);
  const cost = await tx.repeatingCost.findUnique({ where: { id } });
  if (!cost?.nextOn || cost.nextOn > today) return;
  const { organizationId, propertyId, category, amount, vendor, description } = cost;
  // Somebody who saves a form of yesterday brings back a day that was entered this morning.
  const there = await tx.expense.findMany({
    where: { repeatingCostId: id, occurredOn: { gte: cost.nextOn } },
    select: { occurredOn: true },
  });
  const entered = new Set(there.map(({ occurredOn }) => occurredOn.getTime()));
  await tx.expense.createMany({
    data: daysDue(cost, cost.nextOn, today)
      .filter((day) => !entered.has(day.getTime()))
      .map((occurredOn) => ({
        organizationId,
        propertyId,
        category,
        amount,
        vendor,
        description,
        occurredOn,
        repeatingCostId: id,
      })),
  });
  await tx.repeatingCost.update({ where: { id }, data: { nextOn: nextDue(cost, today) } });
}

/** Enters whatever has come due, for one landlord or for all of them. */
export async function enterDueCosts({
  organizationId,
  client = db,
  now = new Date(),
}: { organizationId?: string; client?: PrismaClient; now?: Date } = {}): Promise<void> {
  const today = startOfUtcDay(now);
  const due = await client.repeatingCost.findMany({
    where: { organizationId, nextOn: { lte: today }, property: { archivedAt: null } },
    select: { id: true },
    orderBy: { nextOn: 'asc' },
  });
  for (const { id } of due)
    try {
      await client.$transaction((tx) => enterDue(tx, id, today));
    } catch (error) {
      // It is tried again; the others don't wait for it.
      console.error('A repeating cost could not be entered', error);
    }
}

/** Those of all properties that aren't archived, or of one: what is due next comes first. */
export async function listRepeating(
  organizationId: string,
  propertyId?: string,
  client: PrismaClient = db,
): Promise<RepeatingRow[]> {
  const rows = await client.repeatingCost.findMany({
    where: {
      organizationId,
      propertyId,
      nextOn: { not: null },
      property: propertyId ? undefined : { archivedAt: null },
    },
    select: {
      id: true,
      propertyId: true,
      property: { select: { name: true } },
      category: true,
      amount: true,
      vendor: true,
      description: true,
      everyMonths: true,
      startsOn: true,
      endsOn: true,
      nextOn: true,
    },
    orderBy: [{ nextOn: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
  });
  return rows.map(({ property, amount, everyMonths, nextOn, ...row }) => ({
    ...row,
    propertyName: property.name,
    amountCents: toCents(amount),
    everyMonths: everyMonths as Interval,
    nextOn: nextOn!,
  }));
}

/** Changes a cost from its next time on. What was entered of it stays as it is. */
export async function saveRepeating(
  organizationId: string,
  id: string,
  { amountCents, everyMonths, nextOn, endsOn, ...entered }: RepeatingInput,
  client: PrismaClient = db,
  now = new Date(),
): Promise<void> {
  await client.$transaction(async (tx) => {
    await hold(tx, id);
    const cost = await tx.repeatingCost.findFirst({
      where: { id, organizationId, nextOn: { not: null } },
    });
    if (!cost) throw new ExpenseError('This cost no longer repeats.');
    const property = await tx.property.findFirst({
      where: { id: entered.propertyId, organizationId },
      select: { id: true },
    });
    if (!property) throw new ExpenseError('This property was removed.');
    // One of the 31st stays one, also when a shorter month comes next.
    const same =
      everyMonths === cost.everyMonths &&
      daysDue({ ...cost, endsOn: null }, nextOn, nextOn).length > 0;
    await tx.repeatingCost.update({
      where: { id },
      data: {
        ...entered,
        amount: centsToDecimal(amountCents),
        everyMonths,
        startsOn: same ? cost.startsOn : nextOn,
        nextOn,
        endsOn,
      },
    });
    await enterDue(tx, id, startOfUtcDay(now));
  });
}

/** No more of it. What was entered stays. */
export async function stopRepeating(
  organizationId: string,
  id: string,
  client: PrismaClient = db,
  now = new Date(),
): Promise<void> {
  await client.repeatingCost.updateMany({
    where: { id, organizationId, nextOn: { not: null } },
    data: { nextOn: null, endsOn: startOfUtcDay(now) },
  });
}

/**
 * What each property has of them: entered since eleven months ago, also of those that have stopped, and
 * due from this month on.
 */
export async function returningCosts(
  organizationId: string,
  running: readonly RepeatingRow[],
  month: string,
  client: PrismaClient = db,
): Promise<Map<string, Returning>> {
  const entered = await client.$queryRaw<
    { propertyId: string; category: ExpenseCategoryValue; month: string; cents: bigint }[]
  >`
    SELECT "propertyId", category::text AS category, to_char("occurredOn", 'YYYY-MM') AS month,
           (SUM(amount) * 100)::bigint AS cents
    FROM "Expense"
    WHERE "organizationId" = ${organizationId} AND "repeatingCostId" IS NOT NULL
      AND "occurredOn" >= ${`${addMonths(month, -11)}-01`}::date
    GROUP BY 1, 2, 3`;
  const due = running.flatMap((cost) =>
    Object.entries(dueInMonths(cost, twelveFrom(month))).map(([key, cents]) => ({
      propertyId: cost.propertyId,
      category: cost.category,
      month: key,
      cents,
    })),
  );
  const properties = new Set([...entered, ...due].map(({ propertyId }) => propertyId));
  return new Map(
    [...properties].map((id) => {
      const its = ({ propertyId }: { propertyId: string }) => propertyId === id;
      return [
        id,
        {
          entered: byKind(entered.filter(its).map((row) => ({ ...row, cents: Number(row.cents) }))),
          due: byKind(due.filter(its)),
        },
      ];
    }),
  );
}
