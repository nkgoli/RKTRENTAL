import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { afterAll, describe, expect, it } from 'vitest';
import { connect } from '@/lib/db/connect';
import { deleteLeaseDraft } from '@/lib/lease-create/delete-draft';
import type { About } from '@/lib/notes/core';
import { addNote, changeNote, deleteNote, notesAbout, notesIn } from '@/lib/notes/store';
import { propertiesDb } from '@/lib/properties/data';
import { createLandlord } from './landlord';
import { rolledBack } from './rolled-back';
import { inside, whileOpen } from './while-open';

/** What the team of a landlord writes down about tenants, leases, homes and buildings. */

/** Eight in the evening of December 29 in Chicago. */
const evening = new Date('2026-12-30T02:00:00.000Z');
const later = new Date('2026-12-30T15:00:00.000Z');

/** Maple Court with two homes, one of them let, and Elm House, which is no more than its one home. */
async function office(client: PrismaClient) {
  const landlord = await createLandlord(client, evening);
  const { organizationId } = landlord;
  const maple = await client.property.findFirstOrThrow({ where: { organizationId } });
  const place = { street: '18 Elm St', city: 'Austin', state: 'TX', postalCode: '78701' };
  const { id: elmId } = await client.property.create({
    data: { organizationId, name: 'Elm House', type: 'SINGLE_UNIT', ...place },
  });
  const { id: houseId } = await client.unit.create({
    data: { organizationId, propertyId: elmId, number: 'Whole property', isImplicit: true },
  });
  const lease = await landlord.lease();
  const about = {
    tenant: { tenantId: lease.tenantId },
    lease: { leaseId: lease.id },
    home: { unitId: lease.unitId },
    next: { unitId: await landlord.home() },
    building: { propertyId: maple.id },
    house: { unitId: houseId },
  } satisfies Record<string, About>;
  const jordan = { organizationId, name: 'Jordan Mills' };
  return {
    ...{ ...landlord, client, about, jordan, mapleId: maple.id, elmId, houseId },
    write: (its: About, text: string, by = jordan) => addNote(by, its, text, client),
    /** The texts about something, the latest first. */
    read: async (its: About, org = organizationId) =>
      (await notesAbout(org, its, { client })).map(({ text }) => text),
    /** Writes one as of a moment, and says which it is. */
    written: async (its: object, body: string, createdAt = evening) =>
      (
        await client.note.create({
          data: { organizationId, authorName: 'Jordan Mills', body, createdAt, ...its },
        })
      ).id,
  };
}
type Office = Awaited<ReturnType<typeof office>>;
const gone = (what = 'note') => ({ name: 'NoteError', message: `This ${what} was deleted.` });

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('notes (PostgreSQL)', () => {
  const [prisma, other] = [connect(), connect()];
  afterAll(() => Promise.all([prisma.$disconnect(), other.$disconnect()]));
  const test = (run: (h: Office) => Promise<void>) =>
    rolledBack(prisma, async (client) => run(await office(client)));

  it('stand with what they are about, and nowhere else', () =>
    test(async ({ about, write, read, client, organizationId, mapleId, elmId, houseId }) => {
      const each = Object.entries(about);
      for (const [name, its] of each) await write(its, `About the ${name}`);
      for (const [name, its] of each) expect(await read(its), name).toEqual([`About the ${name}`]);
      // A house is no more than its one home, whichever way somebody came to it.
      await write({ propertyId: elmId }, 'From its page');
      expect((await read(about.house)).toSorted()).toEqual(['About the house', 'From its page']);
      const rows = await client.note.findMany({ where: { organizationId } });
      const kept = (body: string) => {
        const { tenantId, leaseId, propertyId, unitId } = rows.find((row) => row.body === body)!;
        return [tenantId, leaseId, propertyId, unitId];
      };
      expect(kept('About the tenant')).toEqual([about.tenant.tenantId, null, null, null]);
      expect(kept('About the lease')).toEqual([null, about.lease.leaseId, null, null]);
      expect(kept('About the home')).toEqual([null, null, mapleId, about.home.unitId]);
      expect(kept('About the building')).toEqual([null, null, mapleId, null]);
      expect(kept('From its page')).toEqual([null, null, elmId, houseId]);
    }));

  it('say who wrote them, and on what day that was for whoever reads them', () =>
    test(async ({ about, written, write, client, organizationId }) => {
      const first = await written(about.tenant, 'First');
      await client.note.update({ where: { id: first }, data: { editedAt: later } });
      const theirs = await written(about.tenant, 'Last', new Date(evening.getTime() + 1));
      const line = { by: 'Jordan Mills', edited: false };
      const read = (zone?: string) => notesAbout(organizationId, about.tenant, { client, zone });
      expect(await read('America/Chicago')).toEqual([
        { ...line, id: theirs, text: 'Last', on: '2026-12-29' },
        { ...line, id: first, text: 'First', on: '2026-12-29', edited: true },
      ]);
      expect((await read()).map(({ on }) => on)).toEqual(['2026-12-30', '2026-12-30']);
      await write(about.lease, 'Mine', { organizationId, name: 'Casey Holt' });
      const [{ by }] = await notesAbout(organizationId, about.lease, { client });
      expect(by).toBe('Casey Holt');
    }));

  it('can be put right, and still say who wrote them and when', () =>
    test(async ({ about, written, client, organizationId, read }) => {
      for (const its of Object.values(about)) {
        const at = 'unitId' in its || 'propertyId' in its;
        const place = at
          ? {
              ...its,
              ...('unitId' in its &&
                (await client.unit.findUniqueOrThrow({
                  where: { id: its.unitId },
                  select: { propertyId: true },
                }))),
            }
          : its;
        const which = { id: await written(place, 'Called about the leak'), about: its };
        const row = () => client.note.findUnique({ where: { id: which.id } });
        const before = await row();
        const change = (text: string) =>
          changeNote(organizationId, which, text, { client, now: later });
        await change('Called about the leak');
        expect(await row()).toEqual(before);
        await change('Called twice');
        expect(await row()).toEqual({ ...before, body: 'Called twice', editedAt: later });
        await deleteNote(organizationId, which, client);
        expect(await read(its)).toEqual([]);
        await expect(change('Again')).rejects.toMatchObject(gone());
        await expect(deleteNote(organizationId, which, client)).rejects.toMatchObject(gone());
      }
    }));

  it('are only found where they are, by whom they belong to', () =>
    test(async ({ about, written, client, organizationId, mapleId, read }) => {
      const theirs = await office(client);
      const place = { propertyId: mapleId };
      const notes = [
        [about.tenant, await written(about.tenant, 'Kept')],
        [about.lease, await written(about.lease, 'Kept')],
        [about.home, await written({ ...place, ...about.home }, 'Kept')],
        [about.building, await written(place, 'Kept')],
      ] as const;
      for (const [its, id] of notes) {
        const elsewhere = Object.values(about).filter((one) => one !== its);
        const wrong: [string, About][] = [
          ...elsewhere.map((one): [string, About] => [organizationId, one]),
          [theirs.organizationId, its],
          // Also not by somebody who says it is about something of theirs.
          ...Object.values(theirs.about).map((one): [string, About] => [organizationId, one]),
          ...Object.values(theirs.about).map((one): [string, About] => [
            theirs.organizationId,
            one,
          ]),
        ];
        for (const [org, one] of wrong) {
          const which = { id, about: one };
          await expect(changeNote(org, which, 'Mine', { client })).rejects.toMatchObject(gone());
          await expect(deleteNote(org, which, client)).rejects.toMatchObject(gone());
        }
        expect(await read(its)).toEqual(['Kept']);
        expect(await read(its, theirs.organizationId)).toEqual([]);
      }
    }));

  it('are written about nothing that isn’t there', () =>
    test(async ({ client, write, organizationId }) => {
      const theirs = await office(client);
      const nowhere = randomUUID();
      const each = [
        ['tenant', { tenantId: nowhere }, theirs.about.tenant],
        ['lease', { leaseId: nowhere }, theirs.about.lease],
        ['home', { unitId: nowhere }, theirs.about.home],
        ['building', { propertyId: nowhere }, theirs.about.building],
      ] as const;
      for (const [what, none, other] of each)
        for (const its of [none, other])
          await expect(write(its, 'Hi')).rejects.toMatchObject(gone(what));
      const orgs = [organizationId, theirs.organizationId];
      expect(await client.note.count({ where: { organizationId: { in: orgs } } })).toBe(0);
    }));

  it('can be looked up for many homes at once: the latest three, and how many there are', () =>
    test(async ({ about, written, client, organizationId, mapleId, elmId, houseId }) => {
      const at = (minute: number) => new Date(evening.getTime() + minute * 60_000);
      const place = { propertyId: mapleId };
      for (let n = 1; n <= 5; n++) await written({ ...place, ...about.home }, `Home ${n}`, at(n));
      for (let n = 1; n <= 3; n++) await written(place, `Building ${n}`, at(9 - n));
      await written({ propertyId: elmId, unitId: houseId }, 'House');
      await written(about.tenant, 'Tenant');
      await written(about.lease, 'Lease');
      const theirs = await office(client);
      await theirs.write(theirs.about.building, 'Theirs');
      const zone = 'America/Chicago';
      const seen = async (ids: string[], org = organizationId) => {
        const found = await notesIn(org, ids, { client, zone });
        return Object.fromEntries(
          [...found].map(([id, { notes, noteCount }]) => [
            id,
            [noteCount, ...notes.map(({ text }) => text)],
          ]),
        );
      };
      const maple = {
        [about.home.unitId]: [5, 'Home 5', 'Home 4', 'Home 3'],
        [mapleId]: [3, 'Building 1', 'Building 2', 'Building 3'],
      };
      expect(await seen([mapleId])).toEqual(maple);
      expect(await seen([mapleId, elmId])).toEqual({ ...maple, [houseId]: [1, 'House'] });
      expect(await seen([])).toEqual({});
      // Nothing of another landlord's, whatever is asked for.
      expect(await seen([theirs.mapleId])).toEqual({});
      expect(await seen([mapleId, elmId], theirs.organizationId)).toEqual({});
      const [first] = (await notesIn(organizationId, [mapleId], { client, zone })).get(
        mapleId,
      )!.notes;
      expect(first).toMatchObject({ on: '2026-12-29', by: 'Jordan Mills', edited: false });
    }));

  it('go with what they are about', () =>
    test(async ({ about, write, client, organizationId, lease, mapleId }) => {
      const draft = await lease({ status: 'DRAFT', eSignStatus: 'NOT_SENT' });
      await write({ leaseId: draft.id }, 'The draft');
      await write({ tenantId: draft.tenantId }, 'Its tenant');
      await write(about.next, 'The empty home');
      await write(about.home, 'The home');
      const left = async () =>
        (await client.note.findMany({ where: { organizationId } }))
          .map(({ body }) => body)
          .toSorted();
      expect(await deleteLeaseDraft(organizationId, draft.id, client)).toMatchObject({ ok: true });
      expect(await left()).toEqual(['Its tenant', 'The empty home', 'The home']);
      await client.tenant.delete({ where: { id: draft.tenantId } });
      await client.unit.delete({ where: { id: about.next.unitId } });
      expect(await left()).toEqual(['The home']);
      // One about a home stays when its lease ends and somebody else moves in.
      await client.lease.update({
        where: { id: about.lease.leaseId },
        data: { status: 'ENDED' },
      });
      await lease({ unitId: about.home.unitId });
      expect(await left()).toEqual(['The home']);
      expect(await client.note.count({ where: { propertyId: mapleId } })).toBe(1);
    }));

  it.each([
    ['nothing', () => ({})],
    ['two things', ({ about }: Office) => ({ ...about.tenant, ...about.lease })],
    ['a home of another property', (h: Office) => ({ ...h.about.home, propertyId: h.elmId })],
    ['a home without its property', ({ about }: Office) => about.home],
  ])('are never about %s', async (_, its) => {
    await test(async (h) => {
      await expect(
        h.client.$transaction((tx) =>
          tx.note.create({
            data: { organizationId: h.organizationId, authorName: 'x', body: 'x', ...its(h) },
          }),
        ),
      ).rejects.toThrow();
      expect(await h.client.note.count({ where: { organizationId: h.organizationId } })).toBe(0);
    });
  });

  it('follow a building that becomes a house at that very moment', async () => {
    const h = await office(prisma);
    const { organizationId, mapleId, about, jordan } = h;
    try {
      await prisma.lease.deleteMany({ where: { organizationId } });
      await prisma.unit.delete({ where: { id: about.next.unitId } });
      const rest = await prisma.property.findUniqueOrThrow({
        where: { id: mapleId },
        select: {
          ...{ name: true, street: true, city: true, state: true, postalCode: true },
          ...{ yearBuilt: true, hasSharedLaundry: true, isFloodZone: true, ownerId: true },
        },
      });
      // Somebody writes about the building while its type is being changed.
      await whileOpen(
        prisma,
        (tx) =>
          propertiesDb(organizationId, inside(tx)).updateProperty(
            mapleId,
            { ...rest, type: 'SINGLE_UNIT', unitCount: 0 },
            ['type'],
          ),
        () => addNote(jordan, about.building, 'About all of it', other),
      );
      expect(await notesAbout(organizationId, about.home, { client: prisma })).toMatchObject([
        { text: 'About all of it' },
      ]);
      expect(await notesAbout(organizationId, about.building, { client: prisma })).toEqual([]);
    } finally {
      await prisma.organization.delete({ where: { id: organizationId } });
    }
  }, 30_000);
});
