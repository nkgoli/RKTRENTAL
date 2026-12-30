import type { Prisma, PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { nextDue } from '@/lib/expenses/repeating';
import { meaningsOf, wordsOf, type EntryFilter } from '@/lib/expenses/search';
import { centsToDecimal, startOfUtcDay, toCents } from '@/lib/ledger/core';
import { entryPlace, placeNames, placeOf } from '@/lib/properties/places';
import {
  INCOME_CATEGORY_LABELS,
  IncomeError,
  type AnyIncomeInput,
  type IncomeCategoryValue,
  type IncomeInput,
} from './core';
import { enterDue } from './repeats';

export type IncomeRow = AnyIncomeInput & {
  id: string;
  propertyName: string;
  /** The number of its home, where that is one of several. */
  unitNumber: string | null;
  receivedOn: Date;
  /** What it comes back as. */
  repeatingIncomeId: string | null;
};

export type IncomeFilter = EntryFilter<IncomeCategoryValue>;

const matching = (
  organizationId: string,
  { propertyId, unitId, from, before, category, search }: IncomeFilter,
): Prisma.OtherIncomeWhereInput => ({
  organizationId,
  propertyId,
  unitId,
  property: propertyId ? undefined : { archivedAt: null },
  receivedOn: { gte: from, lt: before },
  category,
  AND: wordsOf(search).map((word) => {
    const { contains, others } = meaningsOf(word, INCOME_CATEGORY_LABELS);
    return { OR: [{ payer: contains }, { description: contains }, ...others] };
  }),
});

export const countIncome = (
  organizationId: string,
  filter: IncomeFilter,
  client: PrismaClient = db,
): Promise<number> => client.otherIncome.count({ where: matching(organizationId, filter) });

/** Newest first, and of one day the one entered last. */
export async function listIncome(
  organizationId: string,
  filter: IncomeFilter,
  { skip, take }: { skip: number; take: number },
  client: PrismaClient = db,
): Promise<IncomeRow[]> {
  const rows = await client.otherIncome.findMany({
    where: matching(organizationId, filter),
    orderBy: [{ receivedOn: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }],
    skip,
    take,
    select: {
      id: true,
      propertyId: true,
      unitId: true,
      ...placeNames,
      category: true,
      amount: true,
      receivedOn: true,
      payer: true,
      description: true,
      repeatingIncomeId: true,
    },
  });
  return rows.map(({ property, unit, amount, ...row }) => ({
    ...row,
    ...placeOf({ property, unit }),
    amountCents: toCents(amount),
  }));
}

/**
 * Adds what came in, or puts right what was entered about it. If it comes back, it is entered for every
 * time that has been since, and from now on whenever it is due.
 */
export async function saveIncome(
  organizationId: string,
  incomeId: string | null,
  { amountCents, everyMonths, receivedOn, ...entered }: IncomeInput,
  client: PrismaClient = db,
  now = new Date(),
): Promise<void> {
  await client.$transaction(async (tx) => {
    const place = await entryPlace(tx, organizationId, entered);
    if ('message' in place) throw new IncomeError(place.message);
    const income = { ...entered, ...place, amount: centsToDecimal(amountCents) };
    let id = incomeId;
    if (id) {
      const { count } = await tx.otherIncome.updateMany({
        where: { id, organizationId },
        data: { ...income, receivedOn },
      });
      if (!count) throw new IncomeError('This income was removed.');
    } else
      ({ id } = await tx.otherIncome.create({
        data: { ...income, receivedOn, organizationId },
        select: { id: true },
      }));
    if (!everyMonths || (await repeats(tx, id))) return;
    const rhythm = { everyMonths, startsOn: receivedOn, endsOn: null };
    const { id: repeatingIncomeId } = await tx.repeatingIncome.create({
      data: { ...income, ...rhythm, organizationId, nextOn: nextDue(rhythm, receivedOn) },
      select: { id: true },
    });
    await tx.otherIncome.update({ where: { id }, data: { repeatingIncomeId } });
    await enterDue(tx, repeatingIncomeId, startOfUtcDay(now));
  });
}

/** Whether there is more to come of it already. */
const repeats = async (tx: Prisma.TransactionClient, id: string) =>
  (await tx.otherIncome.count({ where: { id, repeatingIncome: { nextOn: { not: null } } } })) > 0;

export async function removeIncome(
  organizationId: string,
  incomeId: string,
  client: PrismaClient = db,
): Promise<void> {
  await client.otherIncome.deleteMany({ where: { id: incomeId, organizationId } });
}
