import type { Prisma, PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { byNumber } from '@/lib/homes/plan';
import { unitName } from './format';

/** What money is entered for: a property, or one of its homes where it has several. */
export type EntryProperty = {
  id: string;
  name: string;
  /** None of a house: it is no more than its one home. */
  homes?: EntryHome[];
};
/** By its number, as "Unit 4B" or "Townhome 1". */
export type EntryHome = { id: string; name: string };

/** The properties and homes that aren't archived, and one property that may be: the one asked for. */
export async function entryProperties(
  organizationId: string,
  { client = db, also }: { client?: PrismaClient; also?: string } = {},
): Promise<EntryProperty[]> {
  const properties = await client.property.findMany({
    where: { organizationId, OR: [{ archivedAt: null }, ...(also ? [{ id: also }] : [])] },
    select: {
      id: true,
      name: true,
      units: {
        where: { isImplicit: false, status: { not: 'ARCHIVED' } },
        select: { id: true, number: true },
      },
    },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  });
  return properties.map(({ units, ...property }) => ({ ...property, homes: entryHomes(units) }));
}

export const entryHomes = (units: readonly { id: string; number: string }[]): EntryHome[] =>
  units
    .toSorted((a, b) => byNumber.compare(a.number, b.number))
    .map(({ id, number }) => ({ id, name: unitName(number) }));

type Place = { propertyId: string; unitId: string | null };

/** The place that something is entered for, or what to say when it isn't there any more. */
export async function entryPlace(
  client: Pick<Prisma.TransactionClient, 'property' | 'unit'>,
  organizationId: string,
  { propertyId, unitId }: Place,
): Promise<Place | { message: string }> {
  const property = await client.property.findFirst({
    where: { id: propertyId, organizationId },
    select: { id: true },
  });
  if (!property) return { message: 'This property was removed.' };
  if (!unitId) return { propertyId, unitId: null };
  const unit = await client.unit.findFirst({
    where: { id: unitId, propertyId, organizationId },
    select: { isImplicit: true },
  });
  if (!unit) return { message: 'This home was removed.' };
  return { propertyId, unitId: unit.isImplicit ? null : unitId };
}

/** Which places an entry still comes due for: what is archived costs and brings in nothing until it is back. */
export const notArchived = {
  property: { archivedAt: null },
  OR: [{ unitId: null }, { unit: { status: { not: 'ARCHIVED' } } }],
} satisfies Prisma.RepeatingCostWhereInput & Prisma.RepeatingIncomeWhereInput;

/** What a list needs to name the place of an entry. */
export const placeNames = {
  property: { select: { name: true } },
  unit: { select: { number: true, isImplicit: true } },
} as const;

type Named = {
  property: { name: string };
  unit: { number: string; isImplicit: boolean } | null;
};
export const placeOf = ({ property, unit }: Named) => ({
  propertyName: property.name,
  /** The number of its home, where that is one of several. */
  unitNumber: unit && !unit.isImplicit ? unit.number : null,
});
