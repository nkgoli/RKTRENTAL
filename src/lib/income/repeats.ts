import type { Prisma, PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { countsFrom, daysMissing, nextDue, type Interval } from '@/lib/expenses/repeating';
import { addMonths, centsToDecimal, startOfUtcDay, toCents } from '@/lib/ledger/core';
import { entryPlace, notArchived, placeNames, placeOf } from '@/lib/properties/places';
import { returningOf, type Returning } from '@/lib/returns/year';
import {
  IncomeError,
  type AnyIncomeInput,
  type IncomeCategoryValue,
  type RepeatingIncomeInput,
} from './core';

/** Income that comes back, as long as there is more to come. */
export type RepeatingIncomeRow = AnyIncomeInput & {
  id: string;
  propertyName: string;
  /** The number of its home, where that is one of several. */
  unitNumber: string | null;
  everyMonths: Interval;
  startsOn: Date;
  endsOn: Date | null;
  nextOn: Date;
};

/** Nobody else changes it, or enters it, until this is done. */
const hold = (tx: Prisma.TransactionClient, id: string) =>
  tx.$queryRaw`SELECT id FROM "RepeatingIncome" WHERE id = ${id} FOR UPDATE`;

/** Enters it for every day it was due and hasn't been entered. Whoever comes second finds nothing. */
export async function enterDue(
  tx: Prisma.TransactionClient,
  id: string,
  today: Date,
): Promise<void> {
  await hold(tx, id);
  const income = await tx.repeatingIncome.findUnique({ where: { id } });
  const nextOn = income?.nextOn;
  if (!income || !nextOn || nextOn > today) return;
  const { organizationId, propertyId, unitId, category, amount, payer, description } = income;
  const there = await tx.otherIncome.findMany({
    where: { repeatingIncomeId: id, receivedOn: { gte: nextOn } },
    select: { receivedOn: true },
  });
  const entered = there.map(({ receivedOn }) => receivedOn);
  await tx.otherIncome.createMany({
    data: daysMissing({ ...income, nextOn }, entered, today).map((receivedOn) => ({
      organizationId,
      propertyId,
      unitId,
      category,
      amount,
      payer,
      description,
      receivedOn,
      repeatingIncomeId: id,
    })),
  });
  await tx.repeatingIncome.update({ where: { id }, data: { nextOn: nextDue(income, today) } });
}

/** Enters whatever has come due, for one landlord or for all of them. */
export async function enterDueIncome({
  organizationId,
  client = db,
  now = new Date(),
}: { organizationId?: string; client?: PrismaClient; now?: Date } = {}): Promise<void> {
  const today = startOfUtcDay(now);
  const due = await client.repeatingIncome.findMany({
    where: { organizationId, nextOn: { lte: today }, ...notArchived },
    select: { id: true },
    orderBy: { nextOn: 'asc' },
  });
  for (const { id } of due)
    try {
      await client.$transaction((tx) => enterDue(tx, id, today));
    } catch (error) {
      // It is tried again; the others don't wait for it.
      console.error('Repeating income could not be entered', error);
    }
}

/**
 * That of one property or of one home, or of all that aren't archived: what is due next comes first. A
 * property has none of its homes that are archived.
 */
export async function listRepeatingIncome(
  organizationId: string,
  { propertyId, unitId }: { propertyId?: string; unitId?: string } = {},
  client: PrismaClient = db,
): Promise<RepeatingIncomeRow[]> {
  const rows = await client.repeatingIncome.findMany({
    where: {
      organizationId,
      nextOn: { not: null },
      ...(unitId ? {} : notArchived),
      ...((propertyId || unitId) && { propertyId, unitId, property: undefined }),
    },
    select: {
      id: true,
      propertyId: true,
      unitId: true,
      ...placeNames,
      category: true,
      amount: true,
      payer: true,
      description: true,
      everyMonths: true,
      startsOn: true,
      endsOn: true,
      nextOn: true,
    },
    orderBy: [{ nextOn: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
  });
  return rows.map(({ property, unit, amount, everyMonths, nextOn, ...row }) => ({
    ...row,
    ...placeOf({ property, unit }),
    amountCents: toCents(amount),
    everyMonths: everyMonths as Interval,
    nextOn: nextOn!,
  }));
}

/** Changes it from its next time on. What was entered of it stays as it is. */
export async function saveRepeatingIncome(
  organizationId: string,
  id: string,
  { amountCents, everyMonths, nextOn, endsOn, ...entered }: RepeatingIncomeInput,
  client: PrismaClient = db,
  now = new Date(),
): Promise<void> {
  await client.$transaction(async (tx) => {
    await hold(tx, id);
    const income = await tx.repeatingIncome.findFirst({
      where: { id, organizationId, nextOn: { not: null } },
    });
    if (!income) throw new IncomeError('This income no longer repeats.');
    const place = await entryPlace(tx, organizationId, entered);
    if ('message' in place) throw new IncomeError(place.message);
    await tx.repeatingIncome.update({
      where: { id },
      data: {
        ...entered,
        ...place,
        amount: centsToDecimal(amountCents),
        everyMonths,
        startsOn: countsFrom(income, everyMonths, nextOn),
        nextOn,
        endsOn,
      },
    });
    await enterDue(tx, id, startOfUtcDay(now));
  });
}

/** No more of it. What was entered stays. */
export async function stopRepeatingIncome(
  organizationId: string,
  id: string,
  client: PrismaClient = db,
  now = new Date(),
): Promise<void> {
  await client.repeatingIncome.updateMany({
    where: { id, organizationId, nextOn: { not: null } },
    data: { nextOn: null, endsOn: startOfUtcDay(now) },
  });
}

type Where = { propertyId: string; unitId: string | null };

/** What each property has of it since eleven months ago, and from this month on: see `returningOf`. */
export async function returningIncome(
  organizationId: string,
  running: readonly RepeatingIncomeRow[],
  month: string,
  client: PrismaClient = db,
  of?: (where: Where) => string,
): Promise<Map<string, Returning<IncomeCategoryValue>>> {
  const entered = await client.$queryRaw<
    (Where & { category: IncomeCategoryValue; month: string; cents: bigint })[]
  >`
    SELECT "propertyId", "unitId", category::text AS category,
           to_char("receivedOn", 'YYYY-MM') AS month, (SUM(amount) * 100)::bigint AS cents
    FROM "OtherIncome"
    WHERE "organizationId" = ${organizationId} AND "repeatingIncomeId" IS NOT NULL
      AND "receivedOn" >= ${`${addMonths(month, -11)}-01`}::date
    GROUP BY 1, 2, 3, 4`;
  const rows = entered.map((row) => ({ ...row, cents: Number(row.cents) }));
  return returningOf(rows, running, month, of);
}
