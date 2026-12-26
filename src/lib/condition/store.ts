import { createHash } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import { AREAS, may, type Area } from '@/lib/auth/areas';
import type { AuthSession } from '@/lib/auth/session';
import { db } from '@/lib/db/client';
import { ONE_AT_A_TIME, lock } from '@/lib/ledger/store';
import { hasStarted } from '@/lib/leases/current';
import { isOnLast, isOnStay, lastOf, loadStay, type StayLease } from '@/lib/leases/tenancy';
import { newId } from '@/lib/new-id';
import { getStorage } from '@/lib/storage/config';
import { webPictures } from '@/lib/storage/pictures';
import { removeStored } from '@/lib/storage/remove';
import type { StorageAdapter } from '@/lib/storage/types';
import { sanitizeFileName } from '@/lib/storage/validation';
import {
  AT_NAME,
  ConditionError,
  MOST_PHOTOS,
  MOST_ROOMS,
  noteText,
  roomName,
  roomsOf,
  type At,
  type Side,
} from './core';

/** Both sides write to a report. Whatever one of them changes, neither has confirmed any more. */

type Tx = Prisma.TransactionClient;
type Options = { client?: PrismaClient; now?: Date };
type Files = Options & { storage?: Pick<StorageAdapter, 'put' | 'delete'> };

/** Somebody who looks at a report, or writes to it. */
export type Person = {
  organizationId: string;
  side: Side;
  /** Of the login of somebody on the team, or of the tenant. */
  id: string;
  name: string;
};

/** Everybody on the team looks at reports. What becomes of a deposit is for some `areas` only. */
export function personOf(
  session: Pick<
    AuthSession,
    'organizationId' | 'role' | 'areas' | 'subjectId' | 'tenantId' | 'name'
  >,
  areas: readonly Area[] = AREAS,
): Person | null {
  const { organizationId, role, subjectId, tenantId, name } = session;
  if (may(session, ...areas)) return { organizationId, side: 'LANDLORD', id: subjectId, name };
  if (role === 'TENANT' && tenantId) return { organizationId, side: 'TENANT', id: tenantId, name };
  return null;
}

/** Tenants see what their own home was like; how it was left is up to those who lived there last. */
export const mayOpen = (
  { side, id }: Pick<Person, 'side' | 'id'>,
  stay: readonly StayLease[],
  at: At,
  now: Date,
): boolean =>
  stay.length > 0 &&
  (side === 'LANDLORD' || (at === 'MOVE_IN' ? isOnStay(stay, id) : isOnLast(stay, id, now)));

/** Their deposit is settled by what the reports say. */
export async function isSettled(
  client: PrismaClient | Tx,
  organizationId: string,
  stay: readonly Pick<StayLease, 'id'>[],
): Promise<boolean> {
  const leaseId = { in: stay.map(({ id }) => id) };
  return (
    (await client.depositReturn.count({
      where: { organizationId, leaseId, sentAt: { not: null } },
    })) > 0
  );
}

const GONE = 'This is gone. Reload the page.';
const CLOSED = 'This is confirmed. It can’t change any more.';
const NOBODY = { landlordOn: null, landlordBy: null, tenantOn: null, tenantBy: null };

type Of = { reportId: string } | { roomId: string } | { entryId: string };
const holding = (of: Of): Prisma.ConditionReportWhereInput => {
  if ('reportId' in of) return { id: of.reportId };
  const room = 'roomId' in of ? { id: of.roomId } : { entries: { some: { id: of.entryId } } };
  return { rooms: { some: room } };
};

/** The report, held until the transaction is done, if they may write to it. */
async function openReport(tx: Tx, person: Person, of: Of, now: Date) {
  const { organizationId } = person;
  const where = { organizationId, ...holding(of) };
  const found = await tx.conditionReport.findFirst({ where, select: { id: true } });
  if (!found) throw new ConditionError(GONE);
  await tx.$queryRaw`SELECT 1 FROM "ConditionReport" WHERE "id" = ${found.id} FOR UPDATE`;
  const report = await tx.conditionReport.findFirst({ where });
  if (!report) throw new ConditionError(GONE);
  const stay = await loadStay(tx, organizationId, report.leaseId);
  if (!mayOpen(person, stay, report.at, now)) throw new ConditionError(GONE);
  if ((report.landlordOn && report.tenantOn) || (await isSettled(tx, organizationId, stay)))
    throw new ConditionError(CLOSED);
  return report;
}

const change = <T>(
  person: Person,
  of: Of,
  { client = db, now = new Date() }: Options,
  run: (tx: Tx, report: { id: string; at: At }) => Promise<T>,
): Promise<T> =>
  client.$transaction(async (tx) => {
    const report = await openReport(tx, person, of, now);
    const done = await run(tx, report);
    await tx.conditionReport.update({
      where: { id: report.id },
      data: { ...NOBODY, version: { increment: 1 } },
    });
    return done;
  }, ONE_AT_A_TIME);

/**
 * Begins a report with the rooms there are: at the end those they moved in with, else what a home like
 * this has. Asked for again, it stays the one there is.
 */
export async function startReport(
  person: Person,
  leaseId: string,
  at: At,
  { client = db, now = new Date() }: Options = {},
): Promise<string> {
  const { organizationId } = person;
  return client.$transaction(async (tx) => {
    const stay = await loadStay(tx, organizationId, leaseId);
    if (!mayOpen(person, stay, at, now)) throw new ConditionError(GONE);
    await lock(tx, `condition:${stay[0].id}`);
    const reports = await tx.conditionReport.findMany({
      where: { organizationId, leaseId: { in: stay.map(({ id }) => id) } },
      orderBy: { createdAt: 'asc' },
      include: { rooms: { orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] } },
    });
    const same = reports.find((report) => report.at === at);
    if (same) return same.id;
    if (await isSettled(tx, organizationId, stay)) throw new ConditionError(CLOSED);
    const lease = at === 'MOVE_IN' ? stay[0] : lastOf(stay, now)!;
    if (at === 'MOVE_OUT' && !hasStarted(lease, now))
      throw new ConditionError('Nobody has moved in yet.');
    const first = at === 'MOVE_OUT' && reports.find((report) => report.at === 'MOVE_IN')?.rooms;
    const rooms =
      first && first.length
        ? first.map(({ id: beforeId, name }) => ({ name, beforeId }))
        : roomsOf(
            await tx.unit.findFirstOrThrow({
              where: { organizationId, leases: { some: { id: lease.id } } },
              select: { bedrooms: true, bathrooms: true, isImplicit: true },
            }),
          ).map((name) => ({ name }));
    const { id: reportId } = await tx.conditionReport.create({
      data: { organizationId, leaseId: lease.id, at },
    });
    await tx.conditionRoom.createMany({
      data: rooms.map((room, position) => ({ ...room, organizationId, reportId, position })),
    });
    return reportId;
  }, ONE_AT_A_TIME);
}

export const addRoom = (
  person: Person,
  reportId: string,
  name: unknown,
  options: Options = {},
): Promise<string> =>
  change(person, { reportId }, options, async (tx) => {
    const { organizationId } = person;
    const rooms = await tx.conditionRoom.findMany({
      where: { reportId },
      select: { position: true },
    });
    if (rooms.length >= MOST_ROOMS) throw new ConditionError('That’s enough rooms for one home.');
    const position = Math.max(-1, ...rooms.map((room) => room.position)) + 1;
    const { id } = await tx.conditionRoom.create({
      data: { organizationId, reportId, name: roomName(name), position },
    });
    return id;
  });

export const renameRoom = (
  person: Person,
  roomId: string,
  name: unknown,
  options: Options = {},
): Promise<void> =>
  change(person, { roomId }, options, async (tx) => {
    await tx.conditionRoom.update({ where: { id: roomId }, data: { name: roomName(name) } });
  });

/** One that nobody has added anything to. */
export const removeRoom = (person: Person, roomId: string, options: Options = {}): Promise<void> =>
  change(person, { roomId }, options, async (tx) => {
    if (await tx.conditionEntry.count({ where: { roomId } }))
      throw new ConditionError('Something was added to this room. Take that away first.');
    await tx.conditionRoom.updateMany({ where: { beforeId: roomId }, data: { beforeId: null } });
    await tx.depositDeduction.updateMany({ where: { roomId }, data: { roomId: null } });
    await tx.conditionRoom.delete({ where: { id: roomId } });
  });

export const addNote = (
  person: Person,
  roomId: string,
  text: unknown,
  options: Options = {},
): Promise<string> =>
  change(person, { roomId }, options, async (tx) => {
    const { organizationId, side, id: byId, name: by } = person;
    const { id } = await tx.conditionEntry.create({
      data: {
        organizationId,
        roomId,
        side,
        by,
        byId,
        text: noteText(text),
        createdAt: options.now ?? new Date(),
      },
    });
    return id;
  });

/** Large enough to see a scratch, and small enough for a phone's connection. */
const LONGEST_SIDE = 2000;

/** Keeps a photo of a room, upright and without what the camera wrote into it. */
export async function addPhoto(
  person: Person,
  roomId: string,
  photo: Uint8Array,
  { storage = getStorage(), ...options }: Files = {},
): Promise<string> {
  const { client = db, now = new Date() } = options;
  const { organizationId, side, id: byId, name: by } = person;
  // Nobody works on a photo that can't be kept.
  await client.$transaction((tx) => openReport(tx, person, { roomId }, now));
  const [picture] = (await webPictures(photo, [LONGEST_SIDE])) ?? [];
  if (!picture) throw new ConditionError('Choose a JPG or PNG photo.');
  const storageKey = `org/${organizationId}/condition/${newId()}.jpg`;
  await storage.put(storageKey, picture.body, 'image/jpeg');
  try {
    return await change(person, { roomId }, { client, now }, async (tx, report) => {
      const photos = await tx.document.count({
        where: { organizationId, conditionEntry: { room: { reportId: report.id } } },
      });
      if (photos >= MOST_PHOTOS) throw new ConditionError('That’s the most photos there can be.');
      const { name } = await tx.conditionRoom.findUniqueOrThrow({ where: { id: roomId } });
      const { id: conditionEntryId } = await tx.conditionEntry.create({
        data: { organizationId, roomId, side, by, byId, createdAt: now },
      });
      const { id } = await tx.document.create({
        data: {
          organizationId,
          conditionEntryId,
          kind: 'PHOTO',
          name: sanitizeFileName(`${AT_NAME[report.at]} ${name}.jpg`),
          storageKey,
          mimeType: 'image/jpeg',
          sizeBytes: BigInt(picture.body.byteLength),
          contentSha256: createHash('sha256').update(picture.body).digest('hex'),
          createdAt: now,
        },
      });
      return id;
    });
  } catch (error) {
    await removeStored([storageKey], (key) => storage.delete(key));
    throw error;
  }
}

/** Takes a photo or a note away again: a tenant their own, a manager whatever the landlord added. */
export async function removeEntry(
  person: Person,
  entryId: string,
  { storage, ...options }: Files = {},
): Promise<void> {
  const stored = await change(person, { entryId }, options, async (tx) => {
    const { side, byId, photo } = await tx.conditionEntry.findUniqueOrThrow({
      where: { id: entryId },
      include: { photo: { select: { id: true, storageKey: true } } },
    });
    if (side !== person.side || (side === 'TENANT' && byId !== person.id))
      throw new ConditionError('Only who added this can take it away.');
    // Its photo goes with it.
    await tx.conditionEntry.delete({ where: { id: entryId } });
    return photo ? [photo.storageKey] : [];
  });
  await removeStored(stored, storage && ((key) => storage.delete(key)));
}

/**
 * Says that a report is right. `seen` is the version they looked at: nobody confirms what was added
 * since. Once both sides have said so, it stays as it is.
 */
export async function confirmReport(
  person: Person,
  reportId: string,
  seen: number,
  { client = db, now = new Date() }: Options = {},
): Promise<{ closed: boolean }> {
  return client.$transaction(async (tx) => {
    const report = await openReport(tx, person, { reportId }, now);
    if (report.version !== seen)
      throw new ConditionError('Something changed in the meantime. Look at it again.');
    if (!(await tx.conditionEntry.count({ where: { room: { reportId } } })))
      throw new ConditionError('Add a photo or a note first.');
    const { landlordOn, tenantOn } = await tx.conditionReport.update({
      where: { id: reportId },
      data:
        person.side === 'LANDLORD'
          ? { landlordOn: now, landlordBy: person.name }
          : { tenantOn: now, tenantBy: person.name },
    });
    return { closed: Boolean(landlordOn && tenantOn) };
  }, ONE_AT_A_TIME);
}
