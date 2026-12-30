import { Prisma, type PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { centsToDecimal, toCents } from '@/lib/ledger/core';
import { ValueError, type ValueInput, type Valued } from './core';

/** What somebody entered that a property is worth, as the browser gets it. */
export type ValueRow = Valued & { id: string; propertyId: string; source: string | null };

/** The values of every property, or of one: the earliest first. */
export async function listValues(
  organizationId: string,
  propertyId?: string,
  client: PrismaClient = db,
): Promise<ValueRow[]> {
  const rows = await client.propertyValue.findMany({
    where: { organizationId, propertyId, property: { archivedAt: propertyId ? undefined : null } },
    orderBy: [{ valuedOn: 'asc' }, { id: 'asc' }],
    select: { id: true, propertyId: true, amount: true, valuedOn: true, source: true },
  });
  return rows.map(({ amount, valuedOn, ...row }) => ({
    ...row,
    cents: toCents(amount),
    on: valuedOn.toISOString().slice(0, 10),
  }));
}

/** Enters what a property was worth on a day, or puts right what was entered. */
export async function saveValue(
  organizationId: string,
  valueId: string | null,
  propertyId: string,
  { amountCents, valuedOn, source }: ValueInput,
  client: PrismaClient = db,
): Promise<void> {
  const value = { amount: centsToDecimal(amountCents), valuedOn, source };
  try {
    if (valueId) {
      const { count } = await client.propertyValue.updateMany({
        where: { id: valueId, organizationId },
        data: value,
      });
      if (!count) throw new ValueError('This value was removed.');
      return;
    }
    const property = await client.property.findFirst({
      where: { id: propertyId, organizationId },
      select: { id: true },
    });
    if (!property) throw new ValueError('This property was removed.');
    await client.propertyValue.create({ data: { ...value, organizationId, propertyId } });
  } catch (error) {
    // Which of two is right is for them to say.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
      throw new ValueError('', { valuedOn: 'This day has a value already.' });
    throw error;
  }
}

export async function removeValue(
  organizationId: string,
  valueId: string,
  client: PrismaClient = db,
): Promise<void> {
  await client.propertyValue.deleteMany({ where: { id: valueId, organizationId } });
}
