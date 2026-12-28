import type { Prisma } from '@prisma/client';
import { idsOf, membersOf } from './core';
import { mailKey } from './load';

/**
 * Two entries of one person become one (`tenants/merge.ts`), and so does what was said with them: where
 * there are two conversations with the same people then, they are one in the order it was written.
 */

type Tx = Prisma.TransactionClient;

const talk = {
  ...{ id: true, members: true },
  tenants: { select: { tenantId: true, seen: true } },
  readers: { select: { userId: true, seen: true, unread: true } },
  messages: {
    orderBy: { number: 'asc' },
    select: {
      ...{ number: true, messageId: true },
      message: { select: { side: true, everyoneAt: true, createdAt: true } },
    },
  },
} as const satisfies Prisma.ConversationSelect;
type Talk = Prisma.ConversationGetPayload<{ select: typeof talk }>;
type Place = Talk['messages'][number];

/** Nobody writes in a conversation of theirs until this is through. */
export async function lockTalks(tx: Tx, organizationId: string, tenantIds: string[]) {
  await tx.$queryRaw`
    SELECT 1 FROM "Conversation" WHERE "organizationId" = ${organizationId} AND id IN (
      SELECT "conversationId" FROM "ConversationTenant" WHERE "tenantId" = ANY(${tenantIds})
    ) ORDER BY id FOR UPDATE`;
}

/**
 * The messages of two conversations as one. Each keeps its own order. What went to a whole building can
 * be in both, and is there once.
 */
function inOneOrder(one: readonly Place[], other: readonly Place[]): Place[] {
  const rest = [[...one], [...other]];
  const all = new Map<string, Place>();
  while (rest[0].length || rest[1].length) {
    const [a, b] = [rest[0][0], rest[1][0]];
    const next = !b || (a && a.message.createdAt <= b.message.createdAt) ? rest[0] : rest[1];
    const place = next.shift()!;
    if (!all.has(place.messageId)) all.set(place.messageId, place);
  }
  return [...all.values()];
}

/** How far somebody has read who has read so far in each: up to the first that they haven't seen. */
function seenOf(all: readonly Place[], marks: readonly { talk: Talk; seen: number }[]): number {
  const read = new Set(
    marks.flatMap(({ talk: { messages }, seen }) =>
      messages.filter(({ number }) => number <= seen).map(({ messageId }) => messageId),
    ),
  );
  const first = all.findIndex(({ messageId }) => !read.has(messageId));
  return first < 0 ? all.length : first;
}

/** The emails about a message go by its new number, so that nobody is told of it twice. */
async function renameMails(
  tx: Tx,
  organizationId: string,
  into: string,
  numbers: readonly { talk: Talk; to: ReadonlyMap<string, number> }[],
) {
  const taken = new Set<string>();
  const renamed: { id: string; key: string }[] = [];
  for (const { talk: from, to } of numbers) {
    const keys = new Map(
      from.messages.map(({ number, messageId }) => [
        mailKey(from.id, number),
        mailKey(into, to.get(messageId)!),
      ]),
    );
    const mails = await tx.emailDelivery.findMany({
      where: { organizationId, eventKey: { in: [...keys.keys()] } },
      orderBy: { id: 'asc' },
      select: { id: true, eventKey: true, recipient: true },
    });
    for (const { id, eventKey, recipient } of mails) {
      const key = keys.get(eventKey)!;
      // Both can have been told of the same one at one address.
      const isFirst = !taken.has(`${key} ${recipient}`);
      taken.add(`${key} ${recipient}`);
      renamed.push({ id, key: isFirst ? key : `${key}:${id}` });
    }
  }
  if (!renamed.length) return;
  const ids = renamed.map(({ id }) => id);
  // No two have the same name for a moment.
  await tx.$executeRaw`UPDATE "EmailDelivery" SET "eventKey" = 'moving:' || id WHERE id = ANY(${ids})`;
  await tx.$executeRaw`
    UPDATE "EmailDelivery" mail SET "eventKey" = its.key
    FROM unnest(${ids}::text[], ${renamed.map(({ key }) => key)}::text[]) AS its(id, key)
    WHERE mail.id = its.id`;
}

/** Puts one conversation into the other. */
async function join(
  tx: Tx,
  organizationId: string,
  from: Talk,
  into: Talk,
  { goes, stays }: { goes: string; stays: string },
) {
  const both = [into, from];
  const all = inOneOrder(into.messages, from.messages);
  const to = new Map(all.map(({ messageId }, index) => [messageId, index + 1]));
  const last = (is: (message: Place['message']) => boolean) =>
    all.findLastIndex(({ message }) => is(message)) + 1;
  const toThem = all.filter(({ message }) => message.everyoneAt === null);
  const lastAt = Math.max(...toThem.map(({ message }) => message.createdAt.getTime()));

  const tenants = idsOf(into.members).map((tenantId) => ({
    tenantId,
    seen: seenOf(
      all,
      both.flatMap((one) =>
        one.tenants
          .filter((their) => (their.tenantId === goes ? stays : their.tenantId) === tenantId)
          .map(({ seen }) => ({ talk: one, seen })),
      ),
    ),
  }));
  const userIds = new Set(both.flatMap(({ readers }) => readers.map(({ userId }) => userId)));
  const readers = [...userIds].map((userId) => {
    const own = both.flatMap((one) =>
      one.readers
        .filter((their) => their.userId === userId)
        .map((their) => ({ talk: one, ...their })),
    );
    return { userId, seen: seenOf(all, own), unread: own.some(({ unread }) => unread) };
  });

  await renameMails(
    tx,
    organizationId,
    into.id,
    both.map((one) => ({ talk: one, to })),
  );
  // Its messages stay: only where they stand is written anew.
  const its = { organizationId, conversationId: into.id };
  const where = { organizationId, conversationId: { in: both.map(({ id }) => id) } };
  await tx.conversationMessage.deleteMany({ where });
  await tx.conversationTenant.deleteMany({ where });
  await tx.conversationReader.deleteMany({ where });
  await tx.conversation.delete({ where: { id: from.id } });
  await tx.conversationMessage.createMany({
    data: all.map(({ messageId }) => ({ ...its, messageId, number: to.get(messageId)! })),
  });
  await tx.conversationTenant.createMany({ data: tenants.map((one) => ({ ...its, ...one })) });
  await tx.conversationReader.createMany({ data: readers.map((one) => ({ ...its, ...one })) });
  await tx.conversation.update({
    where: { id: into.id },
    data: {
      count: all.length,
      asked: last(({ side }) => side === 'TENANT'),
      answered: last(({ side, everyoneAt }) => side === 'LANDLORD' && everyoneAt === null),
      lastAt: toThem.length ? new Date(lastAt) : null,
    },
  });
}

/** Gives every conversation of one tenant to another. Call `lockTalks` first. */
export async function mergeTalks(
  tx: Tx,
  organizationId: string,
  { goes, stays }: { goes: string; stays: string },
): Promise<void> {
  await tx.message.updateMany({
    where: { organizationId, side: 'TENANT', byId: goes },
    data: { byId: stays },
  });
  const theirs = await tx.conversation.findMany({
    where: { organizationId, tenants: { some: { tenantId: goes } } },
    orderBy: { id: 'asc' },
    select: talk,
  });
  for (const from of theirs) {
    const members = membersOf(idsOf(from.members).map((id) => (id === goes ? stays : id)));
    const into = await tx.conversation.findFirst({
      where: { organizationId, members },
      select: talk,
    });
    if (into) {
      await join(tx, organizationId, from, into, { goes, stays });
      continue;
    }
    // They may have talked in it as two.
    const seen = from.tenants
      .filter(({ tenantId }) => tenantId === goes || tenantId === stays)
      .map((one) => one.seen);
    const its = { organizationId, conversationId: from.id };
    await tx.conversation.update({ where: { id: from.id }, data: { members } });
    await tx.conversationTenant.deleteMany({
      where: { ...its, tenantId: { in: [goes, stays] } },
    });
    await tx.conversationTenant.create({
      data: { ...its, tenantId: stays, seen: Math.max(...seen) },
    });
  }
}
