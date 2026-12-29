import { createHash } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import type { Person, Side } from '@/lib/auth/person';
import { db } from '@/lib/db/client';
import { listText } from '@/lib/lease-create/format';
import { ONE_AT_A_TIME, lock } from '@/lib/ledger/store';
import { hasStarted } from '@/lib/leases/current';
import { isOnLast, isOnStay, lastOf, loadStay, type StayLease } from '@/lib/leases/tenancy';
import { momentOn } from '@/lib/maintenance/reported';
import { newId } from '@/lib/new-id';
import { getStorage } from '@/lib/storage/config';
import { webPictures } from '@/lib/storage/pictures';
import { removeStored } from '@/lib/storage/remove';
import type { StorageAdapter } from '@/lib/storage/types';
import { sanitizeFileName } from '@/lib/storage/validation';
import { parseIsoDate } from '@/lib/tenants/validation';
import {
  AT_NAME,
  ConditionError,
  MOST_PHOTOS,
  MOST_ROOMS,
  noteText,
  roomName,
  roomsOf,
  type At,
} from './core';
import { leaseDay } from './days';

/** Both sides write to a report. Whatever one of them changes, neither has confirmed any more. */

type Tx = Prisma.TransactionClient;
type Options = { client?: PrismaClient; now?: Date };
type Files = Options & { storage?: Pick<StorageAdapter, 'put' | 'delete'> };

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
const UNSIGNED = { tenantOn: null, tenantBy: null, paperBy: null, paperOn: null };
const NOBODY = { landlordOn: null, landlordBy: null, ...UNSIGNED };

type Signed = { landlordOn: Date | null; tenantOn: Date | null; paperOn: Date | null };
/**
 * Both sides have confirmed it. That the tenants signed it on paper is only the landlord's word, so it
 * never keeps one of them from adding something.
 */
export const isConfirmed = ({ landlordOn, tenantOn, paperOn }: Signed, side: Side): boolean =>
  Boolean(landlordOn && tenantOn && !(paperOn && side === 'TENANT'));

type Of = { reportId: string } | { roomId: string } | { entryId: string };
const holding = (of: Of): Prisma.ConditionReportWhereInput => {
  if ('reportId' in of) return { id: of.reportId };
  const room = 'roomId' in of ? { id: of.roomId } : { entries: { some: { id: of.entryId } } };
  return { rooms: { some: room } };
};

/** The report, held until the transaction is done, if they may write to it. */
async function openReport(tx: Tx, person: Person, of: Of, now: Date, undoing = false) {
  const { organizationId } = person;
  const where = { organizationId, ...holding(of) };
  const found = await tx.conditionReport.findFirst({ where, select: { id: true } });
  if (!found) throw new ConditionError(GONE);
  await tx.$queryRaw`SELECT 1 FROM "ConditionReport" WHERE "id" = ${found.id} FOR UPDATE`;
  const report = await tx.conditionReport.findFirst({ where });
  if (!report) throw new ConditionError(GONE);
  const stay = await loadStay(tx, organizationId, report.leaseId);
  if (!mayOpen(person, stay, report.at, now)) throw new ConditionError(GONE);
  const closed = !undoing && isConfirmed(report, person.side);
  if (closed || (await isSettled(tx, organizationId, stay))) throw new ConditionError(CLOSED);
  return { ...report, stay };
}
type Open = Awaited<ReturnType<typeof openReport>>;

const change = <T>(
  person: Person,
  of: Of,
  { client = db, now = new Date() }: Options,
  /** `same` says that the report still says what it said before. */
  run: (tx: Tx, report: Open, same: () => void) => Promise<T>,
): Promise<T> =>
  client.$transaction(async (tx) => {
    const report = await openReport(tx, person, of, now);
    let changed = true;
    const done = await run(tx, report, () => {
      changed = false;
    });
    if (changed)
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
      include: { rooms: { orderBy: [...IN_ORDER] } },
    });
    const same = reports.find((report) => report.at === at);
    if (same) return same.id;
    if (await isSettled(tx, organizationId, stay)) throw new ConditionError(CLOSED);
    const lease = leaseOf(stay, at, now);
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

const IN_ORDER = [{ position: 'asc' }, { createdAt: 'asc' }] as const;

/** One place up or down. The rooms still say the same, so nobody has to confirm them again. */
export const moveRoom = (
  person: Person,
  roomId: string,
  way: 'up' | 'down',
  options: Options = {},
): Promise<void> =>
  change(person, { roomId }, options, async (tx, { id: reportId }, same) => {
    same();
    const rooms = await tx.conditionRoom.findMany({
      where: { reportId },
      orderBy: [...IN_ORDER],
      select: { id: true, position: true },
    });
    const from = rooms.findIndex(({ id }) => id === roomId);
    const to = from + (way === 'up' ? -1 : 1);
    if (!rooms[to]) return;
    [rooms[from], rooms[to]] = [rooms[to], rooms[from]];
    for (const [position, room] of rooms.entries())
      if (room.position !== position)
        await tx.conditionRoom.update({ where: { id: room.id }, data: { position } });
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

/** A photo or a note that is theirs: a tenant's is their own, the landlord's belongs to every manager. */
async function theirEntry(tx: Tx, person: Person, entryId: string, can: string) {
  const entry = await tx.conditionEntry.findUniqueOrThrow({
    where: { id: entryId },
    include: { photo: { select: { id: true, storageKey: true } } },
  });
  if (entry.side !== person.side || (entry.side === 'TENANT' && entry.byId !== person.id))
    throw new ConditionError(`Only who added this can ${can}.`);
  return entry;
}

/** Puts the words of a note right. It keeps the day it was written. */
export const changeNote = (
  person: Person,
  entryId: string,
  typed: unknown,
  options: Options = {},
): Promise<void> =>
  change(person, { entryId }, options, async (tx, _, same) => {
    const { text: before } = await theirEntry(tx, person, entryId, 'change it');
    if (before === null) throw new ConditionError(GONE);
    const text = noteText(typed);
    if (text === before) return same();
    await tx.conditionEntry.update({
      where: { id: entryId },
      data: { text, editedAt: options.now ?? new Date() },
    });
  });

/** What the file of a photo is called. */
const photoName = (at: At, room: string) => sanitizeFileName(`${AT_NAME[at]} ${room}.jpg`);

/** Puts a photo or a note into the room it is about. It keeps its day. */
export const moveEntry = (
  person: Person,
  entryId: string,
  roomId: string,
  options: Options = {},
): Promise<void> =>
  change(person, { entryId }, options, async (tx, { id: reportId, at }, same) => {
    const { roomId: before, photo } = await theirEntry(tx, person, entryId, 'move it');
    if (roomId === before) return same();
    const room = await tx.conditionRoom.findFirst({ where: { id: roomId, reportId } });
    if (!room) throw new ConditionError(GONE);
    await tx.conditionEntry.update({ where: { id: entryId }, data: { roomId } });
    if (photo)
      await tx.document.update({
        where: { id: photo.id },
        data: { name: photoName(at, room.name) },
      });
  });

const YEAR_MS = 366 * 86_400_000;

/** The day they really moved in or out. Without one, it is the lease's again. */
export const saveDay = (
  person: Person,
  reportId: string,
  typed: string,
  options: Options = {},
): Promise<void> =>
  change(person, { reportId }, options, async (tx, { at, stay, day: before }, same) => {
    if (person.side !== 'LANDLORD') throw new ConditionError(GONE);
    const { now = new Date() } = options;
    const usual = leaseDay(stay, at, now);
    let day: Date | null = null;
    if (typed) {
      day = parseIsoDate(typed);
      if (!day || day.getUTCFullYear() < 2000) throw new ConditionError('Enter a valid date.');
      if (day.getTime() > Math.max(now.getTime(), usual?.getTime() ?? 0) + YEAR_MS)
        throw new ConditionError('This date is too far ahead.');
      const other: At = at === 'MOVE_IN' ? 'MOVE_OUT' : 'MOVE_IN';
      const leaseId = { in: stay.map(({ id }) => id) };
      const { organizationId } = person;
      const written = await tx.conditionReport.findFirst({
        where: { organizationId, leaseId, at: other },
        select: { day: true },
      });
      const opposite = written?.day ?? leaseDay(stay, other, now);
      if (opposite && at === 'MOVE_IN' && day > opposite)
        throw new ConditionError('This is after they moved out.');
      if (opposite && at === 'MOVE_OUT' && day < opposite)
        throw new ConditionError('This is before they moved in.');
      if (day.getTime() === usual?.getTime()) day = null;
    }
    if (day?.getTime() === before?.getTime()) return same();
    await tx.conditionReport.update({ where: { id: reportId }, data: { day } });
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
          name: photoName(report.at, name),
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

/** Takes a photo or a note away again. */
export async function removeEntry(
  person: Person,
  entryId: string,
  { storage, ...options }: Files = {},
): Promise<void> {
  const stored = await change(person, { entryId }, options, async (tx) => {
    const { photo } = await theirEntry(tx, person, entryId, 'take it away');
    // Its photo goes with it.
    await tx.conditionEntry.delete({ where: { id: entryId } });
    return photo ? [photo.storageKey] : [];
  });
  await removeStored(stored, storage && ((key) => storage.delete(key)));
}

/** `seen` is the version somebody looked at: nobody confirms what was added since. */
async function assertSeen(tx: Tx, { id: reportId, version }: Open, seen: number) {
  if (version !== seen)
    throw new ConditionError('Something changed in the meantime. Look at it again.');
  if (!(await tx.conditionEntry.count({ where: { room: { reportId } } })))
    throw new ConditionError('Add a photo or a note first.');
}

/** Says that a report is right. Once both sides have said so, it stays as it is. */
export async function confirmReport(
  person: Person,
  reportId: string,
  seen: number,
  { client = db, now = new Date() }: Options = {},
): Promise<{ closed: boolean }> {
  return client.$transaction(async (tx) => {
    await assertSeen(tx, await openReport(tx, person, { reportId }, now), seen);
    const confirmed = await tx.conditionReport.update({
      where: { id: reportId },
      data:
        person.side === 'LANDLORD'
          ? { landlordOn: now, landlordBy: person.name }
          : // Their own word counts for more than a signature that somebody else wrote down.
            { ...UNSIGNED, tenantOn: now, tenantBy: person.name },
    });
    return { closed: isConfirmed(confirmed, person.side) };
  }, ONE_AT_A_TIME);
}

/** Those who are asked about it: whoever moved in, or lives there at the end. */
export const leaseOf = <T extends StayLease>(stay: readonly T[], at: At, now: Date): T =>
  at === 'MOVE_IN' ? stay[0] : lastOf(stay, now)!;

/** Writes down that tenants signed it on paper, by their names and the day they did. */
export async function signedOnPaper(
  person: Person,
  reportId: string,
  seen: number,
  { names, day }: { names: readonly string[]; day: string },
  { client = db, now = new Date() }: Options = {},
): Promise<void> {
  await client.$transaction(async (tx) => {
    const report = await openReport(tx, person, { reportId }, now);
    if (person.side !== 'LANDLORD') throw new ConditionError(GONE);
    if (report.tenantOn && !report.paperOn)
      throw new ConditionError(`${report.tenantBy} has confirmed it already.`);
    await assertSeen(tx, report, seen);
    const tenants = await tx.leaseTenant.findMany({
      where: { leaseId: leaseOf(report.stay, report.at, now).id },
      orderBy: { tenantId: 'asc' },
      select: { tenant: { select: { name: true } } },
    });
    const signers = tenants.map(({ tenant }) => tenant.name).filter((name) => names.includes(name));
    if (!signers.length) throw new ConditionError('Choose who signed.');
    const tenantOn = momentOn(day, now, person.zone);
    if (!tenantOn) throw new ConditionError('Enter a valid date.');
    if (tenantOn === 'ahead') throw new ConditionError('This date is in the future.');
    await tx.conditionReport.update({
      where: { id: reportId },
      data: { tenantOn, tenantBy: listText(signers), paperBy: person.name, paperOn: now },
    });
  }, ONE_AT_A_TIME);
}

/** Takes that back. What the landlord confirmed stays. */
export async function notOnPaper(
  person: Person,
  reportId: string,
  { client = db, now = new Date() }: Options = {},
): Promise<void> {
  await client.$transaction(async (tx) => {
    const { paperOn } = await openReport(tx, person, { reportId }, now, true);
    if (person.side !== 'LANDLORD' || !paperOn) throw new ConditionError(GONE);
    await tx.conditionReport.update({ where: { id: reportId }, data: UNSIGNED });
  }, ONE_AT_A_TIME);
}
