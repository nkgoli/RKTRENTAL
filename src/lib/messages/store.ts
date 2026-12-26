import { createHash } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import type { Person } from '@/lib/auth/person';
import { db } from '@/lib/db/client';
import { runningLease } from '@/lib/leases/current';
import { lock, ONE_AT_A_TIME } from '@/lib/ledger/store';
import { newId } from '@/lib/new-id';
import { getStorage } from '@/lib/storage/config';
import { webPictures } from '@/lib/storage/pictures';
import { removeStored } from '@/lib/storage/remove';
import { StorageError, type StorageAdapter } from '@/lib/storage/types';
import { sanitizeFileName, validateUpload } from '@/lib/storage/validation';
import {
  filesProblem,
  idsOf,
  membersFrom,
  membersOf,
  MESSAGE_LENGTH,
  MessageError,
  notAFile,
} from './core';

/**
 * What a landlord and their tenants write to each other. The same people always go on in the same
 * conversation, and nobody joins one later. What is sent stays as it is.
 */

type Tx = Prisma.TransactionClient;
type Options = { client?: PrismaClient; now?: Date };

const GONE = 'This is gone. Reload the page.';
/** Nobody types that fast. Somebody else's address should not be flooded from here. */
const MOST_AN_HOUR = 100;
const HOUR = 3_600_000;
/** Nobody shares a home with more people than this. */
const MOST_PEOPLE = 50;
/** Enough to read a letter in it. */
const LONGEST_SIDE = 2000;

/**
 * Whether somebody may write to these tenants: in a conversation they have, to one tenant alone, or
 * to everybody on a lease. A tenant is always in it, and only learns of others on a lease of theirs.
 */
export async function mayWrite(
  { organizationId, side, id }: Pick<Person, 'organizationId' | 'side' | 'id'>,
  members: string,
  client: PrismaClient | Tx = db,
): Promise<boolean> {
  const ids = idsOf(members);
  if (!ids.length || ids.length > MOST_PEOPLE) return false;
  if (side === 'TENANT' && !ids.includes(id)) return false;
  if (await client.conversation.count({ where: { organizationId, members } })) return true;
  const found = await client.tenant.count({ where: { organizationId, id: { in: ids } } });
  if (found < ids.length) return false;
  if (ids.length === 1) return true;
  const leases = await client.lease.findMany({
    where: {
      organizationId,
      ...(side === 'TENANT' && { status: { not: 'DRAFT' } }),
      AND: ids.map((tenantId) => ({ tenants: { some: { tenantId } } })),
    },
    select: { _count: { select: { tenants: true } } },
  });
  return leases.some(({ _count }) => _count.tenants === ids.length);
}

/** Everybody who lives in a building today, home by home. */
export async function householdsIn(
  organizationId: string,
  propertyId: string,
  { client = db, now = new Date() }: { client?: PrismaClient | Tx; now?: Date } = {},
): Promise<{ name: string; members: string[] } | null> {
  const property = await client.property.findFirst({
    where: { id: propertyId, organizationId },
    select: {
      name: true,
      units: {
        select: {
          leases: {
            where: { status: 'ACTIVE' },
            select: {
              unitId: true,
              startDate: true,
              endDate: true,
              term: true,
              tenants: { select: { tenantId: true } },
            },
          },
        },
      },
    },
  });
  if (!property) return null;
  const members = property.units.flatMap(({ leases }) => {
    const lease = runningLease(leases, now);
    return lease?.tenants.length ? membersOf(lease.tenants.map(({ tenantId }) => tenantId)) : [];
  });
  // Somebody who rents two homes in it reads it once.
  return { name: property.name, members: [...new Set(members)].sort() };
}

export type NewFile = { name: string; type: string; body: Uint8Array };
export type Outgoing = {
  /** The tenants of a conversation, or a building: then it goes to every home there. */
  to: { members: string } | { building: string };
  text: string;
  files?: readonly NewFile[];
  /** Made up where it is written. The same one is never sent twice. */
  key: string;
};
export type Sent = { id: string; places: { conversationId: string; members: string }[] };

type Kept = {
  kind: 'PHOTO' | 'OTHER';
  name: string;
  mimeType: string;
  storageKey: string;
  body: Uint8Array;
};

/** What is kept of a file: a photo upright, and without where it was taken. */
async function kept(organizationId: string, file: NewFile): Promise<Kept> {
  const { name, type: mimeType, body } = file;
  let type: string;
  try {
    ({ canonicalMime: type } = validateUpload({
      fileName: name,
      mimeType,
      sizeBytes: body.byteLength,
      body,
    }));
  } catch (error) {
    throw error instanceof StorageError ? new MessageError(notAFile(name)) : error;
  }
  const place = `org/${organizationId}/message/${newId()}`;
  if (type !== 'image/jpeg' && type !== 'image/png') {
    const called = sanitizeFileName(name);
    return { kind: 'OTHER', name: called, mimeType: type, storageKey: `${place}-${called}`, body };
  }
  const [picture] = (await webPictures(body, [LONGEST_SIDE])) ?? [];
  if (!picture) throw new MessageError(`“${name}” can’t be read. Choose another photo.`);
  return {
    kind: 'PHOTO',
    name: sanitizeFileName(`${name.replace(/\.[^.]*$/, '')}.jpg`),
    mimeType: 'image/jpeg',
    storageKey: `${place}.jpg`,
    body: picture.body,
  };
}

/** Puts a message into its conversations. They begin with it, where there are none yet. */
async function place(
  tx: Tx,
  person: Person,
  { id: messageId, everyoneAt }: { id: string; everyoneAt: string | null },
  members: string[],
  now: Date,
) {
  const { organizationId, side } = person;
  await tx.conversation.createMany({
    data: members.map((one) => ({ organizationId, members: one, createdAt: now })),
    skipDuplicates: true,
  });
  const where = { organizationId, members: { in: members } };
  const found = await tx.conversation.findMany({ where, select: { id: true, members: true } });
  await tx.conversationTenant.createMany({
    data: found.flatMap(({ id: conversationId, members: of }) =>
      idsOf(of).map((tenantId) => ({ organizationId, conversationId, tenantId })),
    ),
    skipDuplicates: true,
  });
  const ids = found.map(({ id }) => id);
  // Always in the same order, so that two who write to a building don't wait for each other.
  await tx.$queryRaw`SELECT 1 FROM "Conversation" WHERE id = ANY(${ids}) ORDER BY id FOR UPDATE`;
  const toThem = everyoneAt === null;
  const asks = side === 'TENANT';
  const answers = !asks && toThem;
  const numbered = await tx.$queryRaw<{ id: string; members: string; count: number }[]>`
    UPDATE "Conversation" SET
      "count" = "count" + 1,
      "asked" = CASE WHEN ${asks} THEN "count" + 1 ELSE "asked" END,
      "answered" = CASE WHEN ${answers} THEN "count" + 1 ELSE "answered" END,
      "lastAt" = CASE WHEN ${toThem} THEN ${now.toISOString()}::timestamp ELSE "lastAt" END
    WHERE id = ANY(${ids})
    RETURNING id, "members", "count"`;
  await tx.conversationMessage.createMany({
    data: numbered.map(({ id: conversationId, count: number }) => ({
      organizationId,
      conversationId,
      number,
      messageId,
    })),
  });
  // Whoever writes has read what came before. A message to a whole building says nothing about that.
  if (toThem) for (const { id, count } of numbered) await sawUpTo(tx, person, id, count);
  return numbered.map(({ id, members: of }) => ({ conversationId: id, members: of }));
}

/** Sends a message. Sent again with the same key, it is the one that was sent before. */
export async function sendMessage(
  person: Person,
  { to, text: typed, files = [], key }: Outgoing,
  {
    client = db,
    now = new Date(),
    storage = getStorage(),
  }: Options & { storage?: Pick<StorageAdapter, 'put' | 'delete'> } = {},
): Promise<Sent> {
  const { organizationId, side, id: byId, name: by } = person;
  const text = typed.replace(/\r\n?/g, '\n').trim();
  if (!text && !files.length) throw new MessageError('Write something first.');
  if (text.length > MESSAGE_LENGTH)
    throw new MessageError(
      `A message can have up to ${MESSAGE_LENGTH.toLocaleString('en-US')} characters.`,
    );
  const wrong = filesProblem(files.map(({ name, body }) => ({ name, size: body.byteLength })));
  if (wrong) throw new MessageError(wrong);
  if (!/^[\w-]{16,64}$/.test(key)) throw new MessageError(GONE);

  let members: string[];
  let everyoneAt: string | null = null;
  if ('building' in to) {
    const all =
      side === 'LANDLORD' && (await householdsIn(organizationId, to.building, { client, now }));
    if (!all) throw new MessageError(GONE);
    if (!all.members.length) throw new MessageError('Nobody lives there right now.');
    ({ name: everyoneAt, members } = all);
  } else {
    members = [membersFrom(to.members)];
    if (!(await mayWrite(person, members[0], client))) throw new MessageError(GONE);
  }

  const store: Kept[] = [];
  for (const file of files) store.push(await kept(organizationId, file));
  const stored = store.map(({ storageKey }) => storageKey);
  const away = () => removeStored(stored, (one) => storage.delete(one));
  try {
    for (const { storageKey, body, mimeType } of store)
      await storage.put(storageKey, body, mimeType);
    const { again, ...sent } = await client.$transaction(async (tx) => {
      // The same message can come twice at once: from a second press, or from an impatient browser.
      await lock(tx, `message:${organizationId}:${key}`);
      const before = await tx.message.findUnique({
        where: { organizationId_sendKey: { organizationId, sendKey: key } },
        select: {
          id: true,
          side: true,
          byId: true,
          places: { select: { conversationId: true, conversation: { select: { members: true } } } },
        },
      });
      if (before) {
        if (before.side !== side || before.byId !== byId) throw new MessageError(GONE);
        const places = before.places.map(({ conversationId, conversation }) => ({
          conversationId,
          members: conversation.members,
        }));
        return { id: before.id, places, again: true };
      }
      const lately = await tx.message.count({
        where: { organizationId, byId, createdAt: { gt: new Date(now.getTime() - HOUR) } },
      });
      if (lately >= MOST_AN_HOUR)
        throw new MessageError('That’s a lot of messages. Try again in an hour.');
      const { id } = await tx.message.create({
        data: { organizationId, side, by, byId, text, everyoneAt, sendKey: key, createdAt: now },
      });
      await tx.document.createMany({
        data: store.map(({ body, ...file }, sortOrder) => ({
          ...file,
          organizationId,
          messageId: id,
          sortOrder,
          sizeBytes: BigInt(body.byteLength),
          contentSha256: createHash('sha256').update(body).digest('hex'),
          createdAt: now,
        })),
      });
      const places = await place(tx, person, { id, everyoneAt }, members, now);
      return { id, places, again: false };
    }, ONE_AT_A_TIME);
    if (again) await away();
    return sent;
  } catch (error) {
    await away();
    throw error;
  }
}

/** Remembers how far somebody has read. It never goes back. */
async function sawUpTo(tx: PrismaClient | Tx, person: Person, id: string, number: number) {
  if (person.side === 'TENANT')
    await tx.$executeRaw`
      UPDATE "ConversationTenant" t SET "seen" = GREATEST(t."seen", LEAST(${number}, c."count"))
      FROM "Conversation" c
      WHERE c.id = ${id} AND c."organizationId" = ${person.organizationId}
        AND t."conversationId" = c.id AND t."tenantId" = ${person.id}`;
  else
    await tx.$executeRaw`
      INSERT INTO "ConversationReader" ("conversationId", "organizationId", "userId", "seen")
      SELECT c.id, c."organizationId", ${person.id}, LEAST(${number}, c."count")
      FROM "Conversation" c
      WHERE c.id = ${id} AND c."organizationId" = ${person.organizationId}
      ON CONFLICT ("conversationId", "userId") DO UPDATE
      SET "seen" = GREATEST("ConversationReader"."seen", EXCLUDED."seen"), "unread" = false`;
}

const conversationOf = ({ organizationId, side, id }: Person, members: string) => ({
  organizationId,
  members: membersFrom(members),
  ...(side === 'TENANT' && { tenants: { some: { tenantId: id } } }),
});

/** Somebody has looked at a conversation up to the message with this number. */
export async function markSeen(
  person: Person,
  members: string,
  number: number,
  client: PrismaClient = db,
): Promise<void> {
  if (!Number.isSafeInteger(number) || number < 1 || number > 2 ** 31 - 1) return;
  const found = await client.conversation.findFirst({
    where: conversationOf(person, members),
    select: { id: true },
  });
  if (found) await sawUpTo(client, person, found.id, number);
}

/** Keeps a conversation as unread, for somebody on the team who wants to come back to it. */
export async function keepUnread(
  person: Person,
  members: string,
  client: PrismaClient = db,
): Promise<void> {
  if (person.side !== 'LANDLORD') return;
  const { organizationId, id: userId } = person;
  const found = await client.conversation.findFirst({
    // Where no tenant has written yet, there is nothing to come back to.
    where: { ...conversationOf(person, members), asked: { gt: 0 } },
    select: { id: true },
  });
  if (!found) return;
  await client.conversationReader.upsert({
    where: { conversationId_userId: { conversationId: found.id, userId } },
    create: { organizationId, conversationId: found.id, userId, unread: true },
    update: { unread: true },
  });
}
