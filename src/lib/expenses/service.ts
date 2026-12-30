import type { Prisma, PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { centsToDecimal, startOfUtcDay, toCents } from '@/lib/ledger/core';
import { entryPlace, placeNames, placeOf } from '@/lib/properties/places';
import { removeStored } from '@/lib/storage/remove';
import {
  EXPENSE_CATEGORY_LABELS,
  ExpenseError,
  type CostInput,
  type ExpenseCategoryValue,
  type ExpenseInput,
} from './core';
import { nextDue } from './repeating';
import { enterDue } from './repeats';
import { meaningsOf, wordsOf, type EntryFilter } from './search';

export type Receipt = { id: string; name: string };
export type ExpenseRow = CostInput & {
  id: string;
  propertyName: string;
  /** The number of its home, where that is one of several. */
  unitNumber: string | null;
  occurredOn: Date;
  /** What it comes back as. */
  repeatingCostId: string | null;
  receipts: Receipt[];
};

export type ExpenseFilter = EntryFilter<ExpenseCategoryValue>;

const matching = (
  organizationId: string,
  { propertyId, unitId, from, before, category, search }: ExpenseFilter,
): Prisma.ExpenseWhereInput => ({
  organizationId,
  propertyId,
  unitId,
  property: propertyId ? undefined : { archivedAt: null },
  occurredOn: { gte: from, lt: before },
  category,
  AND: wordsOf(search).map((word) => {
    const { contains, others } = meaningsOf(word, EXPENSE_CATEGORY_LABELS);
    return { OR: [{ vendor: contains }, { description: contains }, ...others] };
  }),
});

export const countExpenses = (
  organizationId: string,
  filter: ExpenseFilter,
  client: PrismaClient = db,
): Promise<number> => client.expense.count({ where: matching(organizationId, filter) });

/** Newest first, and of one day the one entered last. */
export async function listExpenses(
  organizationId: string,
  filter: ExpenseFilter,
  { skip, take }: { skip: number; take: number },
  client: PrismaClient = db,
): Promise<ExpenseRow[]> {
  const rows = await client.expense.findMany({
    where: matching(organizationId, filter),
    orderBy: [{ occurredOn: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }],
    skip,
    take,
    select: {
      id: true,
      propertyId: true,
      unitId: true,
      ...placeNames,
      category: true,
      amount: true,
      occurredOn: true,
      vendor: true,
      description: true,
      repeatingCostId: true,
      receipts: { select: { id: true, name: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
    },
  });
  return rows.map(({ property, unit, amount, ...row }) => ({
    ...row,
    ...placeOf({ property, unit }),
    amountCents: toCents(amount),
  }));
}

/**
 * Adds an expense, or puts right what was entered about one, and says which it is. If it comes back,
 * it is entered for every time that has been since, and from now on whenever it is due.
 */
export async function saveExpense(
  organizationId: string,
  expenseId: string | null,
  { amountCents, everyMonths, occurredOn, ...entered }: ExpenseInput,
  client: PrismaClient = db,
  now = new Date(),
): Promise<string> {
  return client.$transaction(async (tx) => {
    const place = await entryPlace(tx, organizationId, entered);
    if ('message' in place) throw new ExpenseError(place.message);
    const cost = { ...entered, ...place, amount: centsToDecimal(amountCents) };
    let id = expenseId;
    if (id) {
      const { count } = await tx.expense.updateMany({
        where: { id, organizationId },
        data: { ...cost, occurredOn },
      });
      if (!count) throw new ExpenseError('This expense was removed.');
    } else
      ({ id } = await tx.expense.create({
        data: { ...cost, occurredOn, organizationId },
        select: { id: true },
      }));
    if (everyMonths && !(await repeats(tx, id))) {
      const rhythm = { everyMonths, startsOn: occurredOn, endsOn: null };
      const { id: repeatingCostId } = await tx.repeatingCost.create({
        data: { ...cost, ...rhythm, organizationId, nextOn: nextDue(rhythm, occurredOn) },
        select: { id: true },
      });
      await tx.expense.update({ where: { id }, data: { repeatingCostId } });
      await enterDue(tx, repeatingCostId, startOfUtcDay(now));
    }
    return id;
  });
}

/** Whether there are more to come of an expense already. */
const repeats = async (tx: Prisma.TransactionClient, id: string) =>
  (await tx.expense.count({ where: { id, repeatingCost: { nextOn: { not: null } } } })) > 0;

/** Its receipts go with it. */
export async function removeExpense(
  organizationId: string,
  expenseId: string,
  client: PrismaClient = db,
  removeFile?: (storageKey: string) => Promise<void>,
): Promise<void> {
  const where = { expenseId, organizationId };
  const receipts = await client.document.findMany({ where, select: { storageKey: true } });
  await client.expense.deleteMany({ where: { id: expenseId, organizationId } });
  await removeStored(
    receipts.map(({ storageKey }) => storageKey),
    removeFile,
  );
}
