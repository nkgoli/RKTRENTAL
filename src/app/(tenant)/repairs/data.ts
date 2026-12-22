import { currentRepairLease } from '@/lib/maintenance/service';
import { db } from '@/lib/db/client';
import type { AuthSession } from '@/lib/auth/session';
import { findTenantLeaseForPortal, tenantLeaseIds } from '@/lib/tenant-portal';
import { unitName } from '@/lib/properties/format';

/**
 * Requests for the signed-in tenant's own unit only: the unit comes from their active lease on
 * the server, never from the browser. History is this tenancy's: their own requests and anything
 * raised on the unit since their lease started, not earlier tenants' requests.
 */
export async function loadTenantRepairs(session: AuthSession) {
  const lease = await findTenantLeaseForPortal(session);
  if (!lease) return null;
  const [current, leaseIds, requests] = await Promise.all([
    currentRepairLease(session, lease.unitId),
    tenantLeaseIds(session, lease.unitId),
    db.maintenanceRequest.findMany({
      where: {
        organizationId: session.organizationId,
        unitId: lease.unitId,
        OR: [
          ...(session.tenantId ? [{ tenantId: session.tenantId }] : []),
          { createdAt: { gte: lease.startDate } },
        ],
      },
      include: {
        photos: {
          include: { document: { select: { id: true, name: true, leaseId: true, unitId: true } } },
          orderBy: { createdAt: 'asc' },
        },
        events: {
          where: { kind: { in: ['COMMENT', 'STATUS_CHANGED'] } },
          orderBy: { createdAt: 'asc' },
        },
      },
      orderBy: { createdAt: 'desc' },
    }),
  ]);
  return {
    canSubmit: Boolean(current),
    leaseIds,
    unitId: lease.unitId,
    // A single-family home has one implicit unit; it is named by the property alone.
    unitLabel: lease.unit.isImplicit ? null : unitName(lease.unit.number),
    propertyName: lease.unit.property.name,
    tenantName: lease.tenants.find((t) => t.tenantId === session.tenantId)?.tenant.name ?? '',
    requests,
  };
}
