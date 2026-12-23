import type { Prisma, PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { centsToDecimal, toCents } from '@/lib/ledger/core';
import { parseDollars } from '@/lib/ledger/payment-input';
import {
  EXPENSE_CATEGORIES,
  EXPENSE_CATEGORY_LABELS,
  type ExpenseCategoryValue,
  type ExpenseInput,
} from './core';

/** What a manager can do something about. */
export class ExpenseError extends Error {}

export type ExpenseRow = ExpenseInput & { id: string; propertyName: string };

export type ExpenseFilter = {
  /** Of this property only; otherwise of all that aren't archived. */
  propertyId?: string;
  from: Date;
  /** Without it there is no end, not even today. */
  before?: Date;
  category?: ExpenseCategoryValue;
  /** Every word of it is in the expense somewhere. */
  search?: string;
};

function mentions(word: string): Prisma.ExpenseWhereInput {
  const contains = { contains: word, mode: 'insensitive' as const };
  const cents = parseDollars(word);
  return {
    OR: [
      { vendor: contains },
      { description: contains },
      { property: { name: contains } },
      {
        category: {
          in: EXPENSE_CATEGORIES.filter((category) =>
            EXPENSE_CATEGORY_LABELS[category].toLowerCase().includes(word.toLowerCase()),
          ),
        },
      },
      ...(cents ? [{ amount: centsToDecimal(cents) }] : []),
    ],
  };
}

const matching = (
  organizationId: string,
  { propertyId, from, before, category, search = '' }: ExpenseFilter,
): Prisma.ExpenseWhereInput => ({
  organizationId,
  propertyId,
  property: propertyId ? undefined : { archivedAt: null },
  occurredOn: { gte: from, lt: before },
  category,
  AND: search.split(/\s+/).filter(Boolean).map(mentions),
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
    include: { property: { select: { name: true } } },
  });
  return rows.map(
    ({ id, propertyId, property, category, amount, occurredOn, vendor, description }) => ({
      id,
      propertyId,
      propertyName: property.name,
      category,
      amountCents: toCents(amount),
      occurredOn,
      vendor,
      description,
    }),
  );
}

/** Adds an expense, or puts right what was entered about one. */
export async function saveExpense(
  organizationId: string,
  expenseId: string | null,
  { amountCents, ...entered }: ExpenseInput,
  client: PrismaClient = db,
): Promise<void> {
  const property = await client.property.findFirst({
    where: { id: entered.propertyId, organizationId },
    select: { id: true },
  });
  if (!property) throw new ExpenseError('This property was removed.');
  const data = { ...entered, amount: centsToDecimal(amountCents) };
  if (!expenseId) {
    await client.expense.create({ data: { ...data, organizationId } });
    return;
  }
  const { count } = await client.expense.updateMany({
    where: { id: expenseId, organizationId },
    data,
  });
  if (!count) throw new ExpenseError('This expense was removed.');
}

export async function removeExpense(
  organizationId: string,
  expenseId: string,
  client: PrismaClient = db,
): Promise<void> {
  await client.expense.deleteMany({ where: { id: expenseId, organizationId } });
}
