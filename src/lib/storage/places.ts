import type { PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { byNumber } from '@/lib/homes/plan';
import { leaseChoices, withNames } from '@/lib/ledger/received';
import { agreementText } from '@/lib/leases/core';
import { unitLabel } from '@/lib/properties/format';
import { keepsFiles } from './access';
import type { FileActor, StoredDocument } from './types';

/** Places of one sort. A place is written "lease:", "unit:" or "property:" and its id. */
export type PlaceGroup = { label: string; places: { value: string; label: string }[] };

/**
 * Where somebody can put a file: on a lease, whatever has become of it, or with a home or a building.
 * Archived homes are left out, except for the one it is at.
 */
export async function placesFor(
  actor: FileActor,
  { unitId, propertyId }: Pick<StoredDocument, 'unitId' | 'propertyId'>,
  { client = db, now = new Date() }: { client?: PrismaClient; now?: Date } = {},
): Promise<PlaceGroup[]> {
  const { organizationId } = actor;
  const [leases, units, properties] = await Promise.all([
    keepsFiles(actor, 'lease')
      ? client.lease.findMany({
          where: { organizationId },
          omit: agreementText,
          include: withNames,
          orderBy: { startDate: 'desc' },
        })
      : [],
    client.unit.findMany({
      where: {
        organizationId,
        OR: [
          { status: { not: 'ARCHIVED' }, property: { archivedAt: null } },
          ...(unitId ? [{ id: unitId }] : []),
        ],
      },
      select: { id: true, number: true, isImplicit: true, property: { select: { name: true } } },
    }),
    client.property.findMany({
      where: {
        organizationId,
        OR: [{ archivedAt: null }, ...(propertyId ? [{ id: propertyId }] : [])],
      },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    }),
  ]);
  const named = leaseChoices(leases, now);
  const onLeases = (isOne: (status: string) => boolean) =>
    named
      .filter(({ lease }) => isOne(lease.status))
      .map(({ id, label }) => ({ value: `lease:${id}`, label }));
  const homes = units.toSorted(
    (a, b) =>
      a.property.name.localeCompare(b.property.name) || byNumber.compare(a.number, b.number),
  );
  return [
    { label: 'Leases', places: onLeases((status) => status === 'ACTIVE') },
    { label: 'Lease drafts', places: onLeases((status) => status === 'DRAFT') },
    {
      label: 'Ended leases',
      places: onLeases((status) => status !== 'ACTIVE' && status !== 'DRAFT'),
    },
    {
      label: 'Homes',
      places: homes.map((unit) => ({
        value: `unit:${unit.id}`,
        label: unitLabel(unit.property, unit),
      })),
    },
    {
      label: 'Properties',
      places: properties.map(({ id, name }) => ({ value: `property:${id}`, label: name })),
    },
  ].filter(({ places }) => places.length > 0);
}
