import type { Prisma, PrismaClient } from '@prisma/client';
import { countsFor, homeWith } from './counts';

type Reader = { organizationId: string; tenantId?: string; ownerId?: string };

/** The leases of a tenant that they may look at: a draft once it was sent to them. */
const openTo = (tenantId: string) =>
  ({
    status: { in: ['ACTIVE', 'DRAFT'] },
    tenants: { some: { tenantId } },
    OR: [{ status: 'ACTIVE' }, { agreements: { some: {} } }],
  }) satisfies Prisma.LeaseWhereInput;

/**
 * Whether somebody may read a rule. For tenants it has to count in their home, today or once they have
 * signed; for an owner, in what they own. The landlord's own people read all of them.
 */
export async function mayRead(
  client: PrismaClient,
  { organizationId, tenantId, ownerId }: Reader,
  ruleId: string,
  now = new Date(),
): Promise<boolean> {
  const rule = await client.houseRule.findFirst({
    where: { id: ruleId, organizationId },
    select: { propertyId: true, leaseId: true, removedAt: true },
  });
  if (!rule) return false;
  if (tenantId) {
    const leases = await client.lease.findMany({
      where: { organizationId, ...openTo(tenantId) },
      select: { id: true },
    });
    for (const { id } of leases) {
      const home = await homeWith(client, organizationId, id, now);
      if (home && countsFor(rule, home)) return true;
    }
    return false;
  }
  if (!ownerId) return true;
  const { propertyId, leaseId, removedAt } = rule;
  if (removedAt) return false;
  const owned = await client.property.count({
    where: {
      organizationId,
      ownerId,
      ...(propertyId && { id: propertyId }),
      ...(leaseId && { units: { some: { leases: { some: { id: leaseId } } } } }),
    },
  });
  return owned > 0;
}
