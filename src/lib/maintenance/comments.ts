import type { Prisma } from '@prisma/client';
import type { AuthSession } from '@/lib/auth/session';
import { db } from '@/lib/db/client';
import { MaintenanceError } from './error';
import { stillTold } from './news';
import { correctable } from './reported';
import { assertRepairer, commentText } from './service';

/** What the office wrote on a repair. What a tenant wrote stays as they wrote it. */

async function ownComment(tx: Prisma.TransactionClient, session: AuthSession, id: string) {
  const comment = await tx.maintenanceEvent.findFirst({
    where: { id, organizationId: session.organizationId, kind: 'COMMENT' },
    select: {
      ...{ id: true, organizationId: true, maintenanceRequestId: true, kind: true, body: true },
      actor: { select: { id: true, role: true } },
    },
  });
  if (!comment) throw new MaintenanceError('This comment was deleted.');
  if (!correctable(session, comment))
    throw new MaintenanceError('Only whoever wrote it can change this comment.');
  return comment;
}

/** Puts a comment right. Whoever was told of it by email isn't told again. */
export async function changeComment(
  session: AuthSession,
  id: string,
  typed: string,
  { client = db, now = new Date() } = {},
): Promise<void> {
  assertRepairer(session);
  const body = commentText(typed);
  await client.$transaction(async (tx) => {
    const comment = await ownComment(tx, session, id);
    if (comment.body !== body)
      await tx.maintenanceEvent.update({ where: { id }, data: { body, editedAt: now } });
  });
}

export async function deleteComment(session: AuthSession, id: string, client = db): Promise<void> {
  assertRepairer(session);
  await client.$transaction(async (tx) => {
    await stillTold(tx, await ownComment(tx, session, id));
    await tx.maintenanceEvent.delete({ where: { id } });
  });
}
