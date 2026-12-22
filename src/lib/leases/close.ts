import type { Prisma } from '@prisma/client';
import { terminationEnd } from './core';
import { hasStarted } from './current';

/**
 * Ends a lease today and frees its home unless someone else still has a lease on it. The move-out is
 * recorded with it, whatever day was planned for it before; a signed lease keeps the dates that were
 * signed. The leases it renewed are over by now as well: a renewal leaves them active, so they close
 * with it. Nobody moved out at the end of those. Before its first day nobody can move out either: the
 * lease is called off, however it was asked for.
 */
export async function closeLease(
  tx: Prisma.TransactionClient,
  organizationId: string,
  lease: { id: string; unitId: string; startDate: Date; endDate: Date; eSignStatus: string },
  status: 'ENDED' | 'TERMINATED',
  today: Date,
): Promise<void> {
  const last = terminationEnd(lease, today);
  const began = hasStarted(lease, today);
  const signed = lease.eSignStatus === 'SIGNED' || lease.eSignStatus === 'PARTIALLY_SIGNED';
  await tx.lease.updateMany({
    where: { id: lease.id, organizationId },
    data: {
      status: began ? status : 'TERMINATED',
      moveOutDate: last,
      ...(signed ? {} : { endDate: last }),
    },
  });
  if (began)
    await tx.lease.updateMany({
      where: {
        organizationId,
        unitId: lease.unitId,
        status: 'ACTIVE',
        startDate: { lt: lease.startDate },
      },
      data: { status: 'ENDED', moveOutDate: null },
    });
  const remaining = await tx.lease.count({
    where: { organizationId, unitId: lease.unitId, status: 'ACTIVE' },
  });
  if (!remaining)
    await tx.unit.updateMany({
      where: { id: lease.unitId, organizationId },
      data: { status: 'VACANT' },
    });
}
