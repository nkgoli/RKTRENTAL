import { currentRepairLease } from '@/lib/maintenance/service';
import { db } from '@/lib/db/client';
import type { AuthSession } from '@/lib/auth/session';
import { findTenantLeaseForPortal, repairsOf, tenantLeases } from '@/lib/tenant-portal';
import { unitName } from '@/lib/properties/format';

/**
 * Requests for the signed-in tenant's own unit only: the unit comes from their active lease on
 * the server, never from the browser.
 */
export async function loadTenantRepairs(session: AuthSession, client = db) {
  const lease = await findTenantLeaseForPortal(session, { client });
  if (!lease) return null;
  const leases = await tenantLeases(session, lease.unitId, client);
  const [current, requests] = await Promise.all([
    currentRepairLease(session, lease.unitId, client),
    client.maintenanceRequest.findMany({
      where: repairsOf(session, lease, leases),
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
    leaseIds: leases.map(({ id }) => id),
    unitId: lease.unitId,
    // A single-family home has one implicit unit; it is named by the property alone.
    unitLabel: lease.unit.isImplicit ? null : unitName(lease.unit.number),
    propertyName: lease.unit.property.name,
    tenantName: lease.tenants.find((t) => t.tenantId === session.tenantId)?.tenant.name ?? '',
    requests,
  };
}
