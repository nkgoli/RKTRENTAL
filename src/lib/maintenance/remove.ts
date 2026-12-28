import type { Prisma } from '@prisma/client';
import type { AuthSession } from '@/lib/auth/session';
import { db } from '@/lib/db/client';
import { removeStored } from '@/lib/storage/remove';
import { enteredByManager } from './reported';
import { assertRepairer } from './service';

/**
 * A repair that the office wrote down by mistake can be deleted, with its photos and comments. What a
 * tenant sent, wrote or showed stays on record: such a repair is cancelled instead.
 */

export type RepairRemoval = {
  /** Why it stays: "Alex Rivera reported it". */
  kept: string | null;
  /** What is deleted with it, counted as a question names it: "2 photos". */
  gone: string[];
};

const holds = {
  tenantId: true,
  tenant: { select: { name: true } },
  photos: {
    select: {
      storageKey: true,
      document: { select: { id: true, storageKey: true, leaseId: true } },
    },
  },
  events: {
    where: { kind: { in: ['CREATED', 'COMMENT'] } },
    select: { kind: true, actor: { select: { name: true, role: true } } },
  },
} as const satisfies Prisma.MaintenanceRequestSelect;
type Held = Prisma.MaintenanceRequestGetPayload<{ select: typeof holds }>;

const counted = (count: number, one: string) =>
  count ? [`${count} ${one}${count === 1 ? '' : 's'}`] : [];

function removalOf({ tenantId, tenant, photos, events }: Held): RepairRemoval {
  const name = tenant?.name ?? 'A tenant';
  const comments = events.filter(({ kind }) => kind === 'COMMENT');
  const writer = comments.find(({ actor }) => actor?.role === 'TENANT')?.actor;
  return {
    kept: !enteredByManager({ tenantId, events })
      ? `${name} reported it`
      : writer
        ? `${writer.name} wrote on it`
        : photos.some(({ document }) => document?.leaseId)
          ? `${name} added a photo`
          : null,
    gone: [
      ...counted(photos.filter(({ document }) => document).length, 'photo'),
      ...counted(comments.length, 'comment'),
    ],
  };
}

const find = (client: Prisma.TransactionClient, organizationId: string, id: string) =>
  client.maintenanceRequest.findFirst({ where: { id, organizationId }, select: holds });

export async function loadRepairRemoval(
  session: AuthSession,
  requestId: string,
  client = db,
): Promise<RepairRemoval | null> {
  assertRepairer(session);
  const its = await find(client, session.organizationId, requestId);
  return its && removalOf(its);
}

/**
 * Deletes a repair, as long as nothing of a tenant's is on it and only that goes along which the question
 * named. Otherwise nothing happens, and what is there now is the answer. What it cost stays under Money.
 */
export async function deleteRepair(
  session: AuthSession,
  requestId: string,
  named: readonly string[],
  { client = db, remove }: { client?: typeof db; remove?: (key: string) => Promise<void> } = {},
): Promise<{ deleted: true } | { removal: RepairRemoval } | null> {
  assertRepairer(session);
  const { organizationId } = session;
  type Done = { removal: RepairRemoval } | { keys: string[] };
  const done = await client.$transaction(async (tx): Promise<Done | null> => {
    // Whoever wants to add something to it waits until this is through, and then finds none.
    await tx.$queryRaw`SELECT "id" FROM "MaintenanceRequest" WHERE "id" = ${requestId} AND "organizationId" = ${organizationId} FOR UPDATE`;
    const its = await find(tx, organizationId, requestId);
    if (!its) return null;
    const removal = removalOf(its);
    if (removal.kept || removal.gone.join() !== named.join()) return { removal };
    const documents = its.photos.flatMap(({ document }) => document ?? []);
    // Its photos and its activity go with it.
    await tx.maintenanceRequest.delete({ where: { id: requestId } });
    await tx.document.deleteMany({
      where: { organizationId, id: { in: documents.map(({ id }) => id) } },
    });
    return {
      keys: [...new Set([...its.photos, ...documents].map(({ storageKey }) => storageKey))],
    };
  });
  if (!done || 'removal' in done) return done;
  await removeStored(done.keys, remove);
  return { deleted: true };
}
