import type { AuthSession } from '@/lib/auth/session';
import { db } from '@/lib/db/client';
import { currentRepairLease } from '@/lib/maintenance/service';
import { findTenantLeaseForPortal, repairsOf, tenantLeases } from '@/lib/tenant-portal';

/** Whether they live there now, so that they can report a repair. */
export async function canReport(session: AuthSession, client = db): Promise<boolean> {
  const lease = await findTenantLeaseForPortal(session, { client });
  return Boolean(lease && (await currentRepairLease(session, lease.unitId, client)));
}

/**
 * The repairs of the signed-in tenant's own home: which one that is comes from their lease on
 * the server, never from the browser.
 */
export async function loadTenantRepairs(session: AuthSession, client = db) {
  const lease = await findTenantLeaseForPortal(session, { client });
  if (!lease) return null;
  const leases = await tenantLeases(session, lease.unitId, client);
  const [current, repairs] = await Promise.all([
    currentRepairLease(session, lease.unitId, client),
    client.maintenanceRequest.findMany({
      where: repairsOf(session, lease, leases),
      include: {
        unit: { select: { number: true } },
        photos: {
          include: { document: { select: { id: true, name: true, leaseId: true, unitId: true } } },
          orderBy: { createdAt: 'asc' },
        },
        events: {
          where: { kind: { in: ['COMMENT', 'STATUS_CHANGED'] } },
          include: { actor: { select: { role: true, name: true } } },
          orderBy: { createdAt: 'asc' },
        },
      },
      orderBy: { createdAt: 'desc' },
    }),
  ]);
  return {
    canReport: Boolean(current),
    leaseIds: leases.map(({ id }) => id),
    unitId: lease.unitId,
    repairs,
  };
}
