import type { PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { byNumber, homeNames } from '@/lib/homes/plan';

/** The homes of a landlord, building by building, to choose one of them. */
export type HomesToLet = { id: string; name: string; homes: { id: string; name: string }[] }[];

/** Every home that somebody can apply for. `kept` is among them even once it is archived. */
export async function homesToLet(
  organizationId: string,
  { kept, client = db }: { kept?: string; client?: PrismaClient } = {},
): Promise<HomesToLet> {
  const units = await client.unit.findMany({
    where: {
      organizationId,
      OR: [
        { status: { not: 'ARCHIVED' }, property: { archivedAt: null } },
        ...(kept ? [{ id: kept }] : []),
      ],
    },
    select: {
      ...{ id: true, number: true, isImplicit: true, propertyId: true },
      property: { select: { id: true, name: true } },
    },
  });
  const names = homeNames(units);
  const buildings = Map.groupBy(units, ({ propertyId }) => propertyId);
  return [...buildings.values()]
    .map((homes) => ({
      ...homes[0].property,
      homes: homes
        .toSorted((a, b) => byNumber.compare(a.number, b.number))
        .map(({ id }) => ({ id, name: names.get(id)!.name })),
    }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}
