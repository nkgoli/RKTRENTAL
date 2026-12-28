import type { Prisma } from '@prisma/client';

/** The office's photos of repairs go where the repair goes. Those of a tenant stay on their lease. */
export const movePhotos = (
  tx: Prisma.TransactionClient,
  organizationId: string,
  requestIds: string[],
  { unitId, propertyId }: { unitId: string | null; propertyId: string },
) =>
  tx.document.updateMany({
    where: {
      ...{ organizationId, leaseId: null },
      maintenancePhoto: { maintenanceRequestId: { in: requestIds } },
    },
    // A file hangs on one thing only.
    data: unitId ? { unitId, propertyId: null } : { unitId: null, propertyId },
  });
