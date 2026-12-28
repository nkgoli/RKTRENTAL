import type { Prisma } from '@prisma/client';
import { activeLeases, homesOf } from '@/lib/leases/current';

/**
 * Whom a repair still concerns. What somebody reported about their own home does as long as they have
 * it. What they reported about a neighbor's, or about the whole building, does as long as they live there.
 */

type At = { unitId: string | null; propertyId: string };

/** Every home somebody has or had. */
export const residences = {
  leases: {
    where: { lease: { status: { not: 'DRAFT' } } },
    select: {
      lease: {
        select: {
          ...{ id: true, unitId: true, status: true, startDate: true },
          unit: { select: { propertyId: true, leases: activeLeases } },
        },
      },
    },
  },
  formerLeases: { select: { lease: { select: { unitId: true } } } },
} as const satisfies Prisma.TenantSelect;

type Resident = Prisma.TenantGetPayload<{ select: typeof residences }>;

export function concerns(
  { leases, formerLeases }: Resident,
  { unitId, propertyId }: At,
  now = new Date(),
): boolean {
  const own = leases.map(({ lease }) => lease);
  const homes = homesOf(own, now);
  const was = [...own, ...formerLeases.map(({ lease }) => lease)];
  if (unitId && was.some((lease) => lease.unitId === unitId)) return homes.has(unitId);
  return own.some((lease) => homes.has(lease.unitId) && lease.unit.propertyId === propertyId);
}

/** What a tenant reported in a building that is about no home of theirs. */
export const reportedNearby = (tenantId: string, propertyId: string) =>
  ({
    ...{ tenantId, propertyId },
    OR: [
      { unitId: null },
      {
        unit: {
          leases: {
            none: {
              status: { not: 'DRAFT' },
              OR: [{ tenants: { some: { tenantId } } }, { formerTenants: { some: { tenantId } } }],
            },
          },
        },
      },
    ],
  }) satisfies Prisma.MaintenanceRequestWhereInput;
