import type { Prisma, PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { byNumber } from '@/lib/homes/plan';
import { MaintenanceError } from './error';
import { residentsOf } from './reported';
import { whereLabel, type RepairBuilding, type Where } from './where';

/** The homes and buildings that something can be repaired in, and who can have told of it. */

/** Who lives in a unit, for a request that reaches the manager by phone or in person. */
const residents = {
  where: { status: 'ACTIVE' },
  select: {
    status: true,
    startDate: true,
    tenants: {
      select: { tenant: { select: { id: true, name: true } } },
      orderBy: { isPrimary: 'desc' },
    },
  },
  orderBy: { startDate: 'asc' },
} satisfies Prisma.Unit$leasesArgs;

/** Every home and building that a repair can be in, and who lives there to tell of it. */
export async function loadRepairPlaces(
  organizationId: string,
  client: PrismaClient = db,
): Promise<RepairBuilding[]> {
  const properties = await client.property.findMany({
    where: { organizationId, archivedAt: null },
    select: {
      ...{ id: true, name: true, type: true },
      units: {
        where: { status: { not: 'ARCHIVED' } },
        select: { id: true, number: true, isImplicit: true, leases: residents },
      },
    },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  });
  return properties.map(({ type, units, ...property }) => ({
    ...property,
    whole: type === 'MULTI_UNIT',
    homes: units
      .toSorted((a, b) => byNumber.compare(a.number, b.number))
      .map(({ leases, ...unit }) => ({
        id: unit.id,
        name: whereLabel(property, unit),
        tenants: residentsOf(leases),
      })),
  }));
}

type Place = {
  propertyId: string;
  unitId: string | null;
  property: { id: string; name: string };
  unit: { number: string; isImplicit: boolean } | null;
};

/** A home or a building that something can be repaired in, as long as it is there. */
export async function findPlace(
  client: Pick<Prisma.TransactionClient, 'unit' | 'property'>,
  organizationId: string,
  at: Where,
): Promise<Place | null> {
  if ('unitId' in at) {
    const unit = await client.unit.findFirst({
      where: {
        ...{ id: at.unitId, organizationId },
        status: { not: 'ARCHIVED' },
        property: { archivedAt: null },
      },
      select: {
        ...{ id: true, number: true, isImplicit: true },
        property: { select: { id: true, name: true } },
      },
    });
    return unit && { propertyId: unit.property.id, unitId: unit.id, property: unit.property, unit };
  }
  // A house is no more than its one home.
  const property = await client.property.findFirst({
    where: { id: at.propertyId, organizationId, archivedAt: null, type: 'MULTI_UNIT' },
    select: { id: true, name: true },
  });
  return property && { propertyId: property.id, unitId: null, property, unit: null };
}

export async function placeOf(
  client: Pick<Prisma.TransactionClient, 'unit' | 'property'>,
  organizationId: string,
  at: Where | null,
): Promise<Place> {
  const place = at && (await findPlace(client, organizationId, at));
  if (!place) throw new MaintenanceError('Choose where it is.', 'place');
  return place;
}

/** Whether a tenant has a home now, or a home in a building. */
export async function livesAt(
  client: Pick<Prisma.TransactionClient, 'leaseTenant'>,
  organizationId: string,
  at: Where,
  tenantId: string,
): Promise<boolean> {
  const lease = { status: 'ACTIVE', ...('unitId' in at ? at : { unit: at }) } as const;
  const lives = await client.leaseTenant.findFirst({
    where: { tenantId, organizationId, lease },
    select: { tenantId: true },
  });
  return Boolean(lives);
}

/** Whoever lives in a building can have told of something in it, also where it isn't their home. */
export async function assertResident(
  client: Pick<Prisma.TransactionClient, 'leaseTenant'>,
  organizationId: string,
  { propertyId }: { propertyId: string },
  tenantId: string,
) {
  if (!(await livesAt(client, organizationId, { propertyId }, tenantId)))
    throw new MaintenanceError('Choose a tenant who lives there.', 'tenantId');
}
