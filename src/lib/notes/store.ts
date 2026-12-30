import type { Prisma, PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { dayIn } from '@/lib/reader-day';
import type { About, Note, Noted } from './core';

/** As many of the latest as a panel has room for. */
const IN_PANEL = 3;

/** A note can't be written or changed: it is gone, or what it is about. */
export class NoteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NoteError';
  }
}

type Actor = { organizationId: string; name: string };
type Row = { id: string; body: string; authorName: string; createdAt: Date; editedAt: Date | null };

const noteOf = (zone: string | undefined, row: Row): Note => ({
  id: row.id,
  text: row.body,
  by: row.authorName,
  on: dayIn(zone, row.createdAt),
  edited: row.editedAt !== null,
});

const nounOf = (about: About) =>
  'tenantId' in about
    ? 'tenant'
    : 'leaseId' in about
      ? 'lease'
      : 'unitId' in about
        ? 'home'
        : 'building';

/** The notes about it, and no others: those of a building are about none of its homes. */
const its = (organizationId: string, about: About) => ({
  organizationId,
  ...about,
  ...('propertyId' in about && { unitId: null }),
});

/** Where a note about it is kept, or null if it isn't there any more. */
async function placeOf(tx: Prisma.TransactionClient, organizationId: string, about: About) {
  const only = (id: string) => ({ where: { id, organizationId } });
  if ('tenantId' in about) return (await tx.tenant.count(only(about.tenantId))) ? about : null;
  if ('leaseId' in about) return (await tx.lease.count(only(about.leaseId))) ? about : null;
  if ('unitId' in about) {
    const unit = await tx.unit.findFirst({ ...only(about.unitId), select: { propertyId: true } });
    return unit && { ...about, ...unit };
  }
  // It doesn't become a house while somebody writes about the building.
  await tx.$queryRaw`SELECT "id" FROM "Property" WHERE "id" = ${about.propertyId} AND "organizationId" = ${organizationId} FOR SHARE`;
  const property = await tx.property.findFirst({
    ...only(about.propertyId),
    select: { units: { where: { isImplicit: true }, select: { id: true } } },
  });
  // A house is no more than its one home.
  return property && { ...about, unitId: property.units[0]?.id ?? null };
}

/** All notes about something, the latest first. */
export async function notesAbout(
  organizationId: string,
  about: About,
  { client = db, zone }: { client?: PrismaClient; zone?: string } = {},
): Promise<Note[]> {
  const rows = await client.note.findMany({
    where: its(organizationId, about),
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  });
  return rows.map((row) => noteOf(zone, row));
}

/** The latest notes about every home of these properties, and about their buildings, by its id. */
export async function notesIn(
  organizationId: string,
  propertyIds: string[],
  { client = db, zone }: { client?: PrismaClient; zone?: string } = {},
): Promise<Map<string, Noted>> {
  const found = new Map<string, Noted>();
  if (!propertyIds.length) return found;
  const rows = await client.$queryRaw<(Row & { place: string; count: number })[]>`
    SELECT * FROM (
      SELECT "id", "body", "authorName", "createdAt", "editedAt", "place",
        (count(*) OVER (PARTITION BY "place"))::int AS "count",
        row_number() OVER (PARTITION BY "place" ORDER BY "createdAt" DESC, "id" DESC) AS "number"
      FROM (
        SELECT *, coalesce("unitId", "propertyId") AS "place" FROM "Note"
        WHERE "organizationId" = ${organizationId} AND "propertyId" = ANY(${propertyIds})
      ) "about"
    ) "latest" WHERE "number" <= ${IN_PANEL} ORDER BY "place", "number"`;
  for (const { place, count, ...row } of rows) {
    const noted = found.get(place) ?? { notes: [], noteCount: count };
    noted.notes.push(noteOf(zone, row));
    found.set(place, noted);
  }
  return found;
}

export async function addNote(
  { organizationId, name }: Actor,
  about: About,
  text: string,
  client: PrismaClient = db,
): Promise<void> {
  await client.$transaction(async (tx) => {
    const place = await placeOf(tx, organizationId, about);
    if (!place) throw new NoteError(`This ${nounOf(about)} was deleted.`);
    await tx.note.create({ data: { organizationId, ...place, authorName: name, body: text } });
  });
}

/** A note of what it is about. */
type Which = { id: string; about: About };
const gone = () => new NoteError('This note was deleted.');

/** Puts a note right. Who wrote it, and when, stays. */
export async function changeNote(
  organizationId: string,
  { id, about }: Which,
  text: string,
  { client = db, now = new Date() }: { client?: PrismaClient; now?: Date } = {},
): Promise<void> {
  await client.$transaction(async (tx) => {
    const where = { id, ...its(organizationId, about) };
    const note = await tx.note.findFirst({ where, select: { body: true } });
    if (!note) throw gone();
    if (note.body !== text)
      await tx.note.updateMany({ where, data: { body: text, editedAt: now } });
  });
}

export async function deleteNote(
  organizationId: string,
  { id, about }: Which,
  client: PrismaClient = db,
): Promise<void> {
  const { count } = await client.note.deleteMany({ where: { id, ...its(organizationId, about) } });
  if (!count) throw gone();
}
