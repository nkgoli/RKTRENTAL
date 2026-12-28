import type { Prisma, PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { lockApplications, measureChosen } from '@/lib/leasing/applicants';
import { wasDeclined } from '@/lib/screening/decline';
import { syncGroupStatus } from '@/lib/screening/groups';

/**
 * An application that was entered by mistake can be deleted, with all that came of it. One that a
 * decision was emailed about, or that a tenant came of, is part of a record and stays.
 */

export type ApplicationRemoval = {
  /** Why it is kept: they were told that they were declined, or are a tenant now. */
  kept: 'letter' | 'tenant' | null;
  /** What is deleted with it, as a question names it: "2 screening reports". */
  gone: string[];
};

async function held(
  client: PrismaClient | Prisma.TransactionClient,
  organizationId: string,
  id: string,
) {
  const one = await client.application.findFirst({
    where: { id, organizationId },
    select: {
      ...{ unitId: true, applicationGroupId: true, promotedTenantId: true },
      invitation: { select: { id: true } },
      _count: { select: { reports: true } },
    },
  });
  if (!one) return null;
  const { invitation, _count } = one;
  const removal: ApplicationRemoval = {
    kept: (await wasDeclined(organizationId, id, client))
      ? 'letter'
      : one.promotedTenantId
        ? 'tenant'
        : null,
    gone: [
      ...(_count.reports
        ? [`${_count.reports} screening report${_count.reports === 1 ? '' : 's'}`]
        : []),
      ...(invitation ? ['their invitation'] : []),
    ],
  };
  return { ...one, removal };
}

export async function loadApplicationRemoval(
  organizationId: string,
  id: string,
  client: PrismaClient = db,
): Promise<ApplicationRemoval | null> {
  return (await held(client, organizationId, id))?.removal ?? null;
}

/**
 * Deletes an application, as long as it needn't be kept and only that goes along which the question
 * named. Otherwise nothing happens, and what is there now is the answer.
 */
export async function deleteApplication(
  organizationId: string,
  id: string,
  named: readonly string[],
  { client = db, now = new Date() }: { client?: PrismaClient; now?: Date } = {},
): Promise<{ deleted: true } | { removal: ApplicationRemoval } | null> {
  return client.$transaction(async (tx) => {
    await lockApplications(tx, organizationId, id);
    const one = await held(tx, organizationId, id);
    if (!one) return null;
    const { removal, unitId, applicationGroupId } = one;
    if (removal.kept || removal.gone.join() !== named.join()) return { removal };
    // Its link is no good any more, and they can be asked once more.
    await tx.applicationInvitation.deleteMany({ where: { organizationId, applicationId: id } });
    await tx.application.delete({ where: { id } });
    if (applicationGroupId) await syncGroupStatus(tx, organizationId, applicationGroupId);
    await measureChosen(tx, organizationId, unitId, now);
    return { deleted: true };
  });
}
