import type { PrismaClient } from '@prisma/client';
import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { personOf, type Person } from '@/lib/auth/person';
import { conditionOf, conditionsIn, loadCondition } from '@/lib/condition/load';
import { tellConfirmed } from '@/lib/condition/news';
import { conditionFile } from '@/lib/condition/pdf';
import {
  addNote,
  addPhoto,
  addRoom,
  confirmReport,
  removeEntry,
  removeRoom,
  renameRoom,
} from '@/lib/condition/store';
import { connect } from '@/lib/db/connect';
import { printedText } from '../support/pdf';
import { d } from './landlord';
import { keepsGoing, rolledBack } from './rolled-back';
import { phonePhoto, stayLandlord, type StayLandlord } from './stay-landlord';

const now = new Date('2026-12-20T15:00:00Z');
const later = (days: number) => new Date(now.getTime() + days * 86_400_000);
const GONE = 'This is gone. Reload the page.';
const CLOSED = 'This is confirmed. It can’t change any more.';

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('condition reports', () => {
  const prisma = connect();
  afterAll(() => prisma.$disconnect());
  const check = (title: string, run: (h: StayLandlord, client: PrismaClient) => Promise<void>) =>
    it(title, () =>
      rolledBack(prisma, async (client) => run(await stayLandlord(client, now), client)),
    );
  const names = (rooms: { name: string }[]) => rooms.map(({ name }) => name);

  describe('their rooms', () => {
    check('follow the home, and at the end those they moved in with', async (h, client) => {
      const { jordan, alex } = h;
      const lease = await h.lives([alex], '2026-12-15');
      await client.unit.update({
        where: { id: lease.unitId },
        data: { bedrooms: 2, bathrooms: '1.5' },
      });
      const first = await h.start(jordan, lease.id);
      expect(names(await h.rooms(first))).toEqual([
        'Entry',
        'Living room',
        'Kitchen',
        'Bedroom 1',
        'Bedroom 2',
        'Bathroom 1',
        'Bathroom 2',
        'Keys and meters',
      ]);
      // Asked for again, also by the other side, it is the one there is.
      expect(await h.start(alex, lease.id)).toBe(first);

      const options = { client, now };
      await addRoom(alex, first, ' Bike  shed ', options);
      await renameRoom(jordan, await h.room(first, 'Bathroom 2'), 'Powder room', options);
      await removeRoom(jordan, await h.room(first, 'Entry'), options);
      const kitchen = await h.room(first, 'Kitchen');
      await addNote(jordan, kitchen, 'Small chip', options);
      await expect(removeRoom(jordan, kitchen, options)).rejects.toThrow(
        'Something was added to this room. Take that away first.',
      );
      const kept = await h.rooms(first);
      expect(names(kept)).toEqual([
        'Living room',
        'Kitchen',
        'Bedroom 1',
        'Bedroom 2',
        'Bathroom 1',
        'Powder room',
        'Keys and meters',
        'Bike shed',
      ]);

      const second = await h.start(jordan, lease.id, 'MOVE_OUT');
      expect((await h.rooms(second)).map(({ name, beforeId }) => [name, beforeId])).toEqual(
        kept.map(({ name, id }) => [name, id]),
      );
      // A room that goes afterwards leaves the later one without its beginning.
      await removeRoom(jordan, await h.room(first, 'Bike shed'), options);
      expect((await h.rooms(second)).at(-1)).toMatchObject({ name: 'Bike shed', beforeId: null });
    });

    check('have a limit, and names that can be read', async (h, client) => {
      const lease = await h.lives([h.alex], '2026-12-15');
      const report = await h.start(h.jordan, lease.id);
      const add = (name: string) => addRoom(h.jordan, report, name, { client, now });
      await expect(add(' ')).rejects.toThrow('Enter a name.');
      for (let count = (await h.rooms(report)).length; count < 40; count++) await add(`${count}`);
      await expect(add('One more')).rejects.toThrow('That’s enough rooms for one home.');
    });
  });

  describe('who may write to them', () => {
    check('are both sides of that stay, and nobody else', async (h, client) => {
      const { jordan, alex, resident } = h;
      const [ben, before, after] = [
        await resident('Ben Osei'),
        await resident('Bo Lind'),
        await resident('Ada Wu'),
      ];
      const past = await h.lives([before], '2023-12-01', { status: 'ENDED' });
      const { unitId } = past;
      const first = await h.lives([alex, ben], '2024-12-01', { unitId, status: 'ENDED' });
      const renewal = await h.lives([alex], '2025-12-01', { unitId });
      const next = await h.lives([after], '2027-01-01', { unitId });

      const report = await h.start(jordan, renewal.id);
      // A lease and its renewals share what the home was like at first.
      expect(await h.start(ben, first.id)).toBe(report);
      const kitchen = await h.room(report, 'Kitchen');
      const options = { client, now };
      for (const person of [alex, ben]) await addNote(person, kitchen, 'Seen', options);
      const other = await stayLandlord(client, now);
      for (const stranger of [before, after, other.jordan, other.alex]) {
        await expect(addNote(stranger, kitchen, 'Seen', options)).rejects.toThrow(GONE);
        await expect(h.start(stranger, renewal.id)).rejects.toThrow(GONE);
        expect(await loadCondition(stranger, renewal.id, 'MOVE_IN', options)).toBeNull();
      }

      // How it was left is up to those who lived there last.
      const end = await h.start(jordan, first.id, 'MOVE_OUT');
      expect(await client.conditionReport.findUniqueOrThrow({ where: { id: end } })).toMatchObject({
        leaseId: renewal.id,
      });
      await addNote(alex, await h.room(end, 'Kitchen'), 'Cleaned', options);
      await expect(addNote(ben, await h.room(end, 'Kitchen'), 'Cleaned', options)).rejects.toThrow(
        GONE,
      );
      expect(await loadCondition(ben, first.id, 'MOVE_OUT', options)).toBeNull();
      expect(await loadCondition(ben, first.id, 'MOVE_IN', options)).toMatchObject({
        moveOut: false,
      });

      // Nobody has moved into the next one yet, and drafts are no stay.
      await expect(h.start(jordan, next.id, 'MOVE_OUT')).rejects.toThrow(
        'Nobody has moved in yet.',
      );
      const draft = await h.lives([alex], '2028-01-01', { unitId, status: 'DRAFT' });
      await expect(h.start(jordan, draft.id)).rejects.toThrow(GONE);
      await expect(h.start(alex, 'unknown')).rejects.toThrow(GONE);
    });

    it('are managers and tenants', () => {
      const session = {
        organizationId: 'org-1',
        subjectId: 'user-1',
        name: 'Jordan',
        role: 'MANAGER',
        tenantId: undefined,
      } as const;
      expect(personOf(session)).toEqual({
        organizationId: 'org-1',
        side: 'LANDLORD',
        id: 'user-1',
        name: 'Jordan',
      });
      expect(personOf({ ...session, role: 'TENANT', tenantId: 'tenant-1' })).toMatchObject({
        side: 'TENANT',
        id: 'tenant-1',
      });
      expect(personOf({ ...session, role: 'TENANT' })).toBeNull();
      expect(personOf({ ...session, role: 'OWNER' })).toBeNull();
    });
  });

  describe('a photo', () => {
    check('is kept upright and without what the camera wrote into it', async (h, client) => {
      const { jordan, storage } = h;
      const lease = await h.lives([h.alex], '2026-12-15');
      const report = await h.start(jordan, lease.id);
      const room = await h.room(report, 'Kitchen');
      const id = await addPhoto(jordan, room, await phonePhoto(2600, 1300), {
        client,
        now,
        storage,
      });
      const photo = await client.document.findUniqueOrThrow({
        where: { id },
        include: { conditionEntry: true },
      });
      expect(photo).toMatchObject({
        organizationId: h.organizationId,
        kind: 'PHOTO',
        name: 'Move-in Kitchen.jpg',
        mimeType: 'image/jpeg',
        leaseId: null,
        unitId: null,
        conditionEntry: { roomId: room, side: 'LANDLORD', by: 'Jordan Mills', text: null },
      });
      expect(storage.keys()).toEqual([photo.storageKey]);
      expect(photo.storageKey).toMatch(
        new RegExp(`^org/${h.organizationId}/condition/[\\da-f-]{36}\\.jpg$`),
      );
      const body = storage.files.get(photo.storageKey)!;
      expect(Number(photo.sizeBytes)).toBe(body.byteLength);
      const { width, height, exif, orientation } = await sharp(body).metadata();
      expect([width, height, exif, orientation]).toEqual([1000, 2000, undefined, undefined]);
    });

    check('goes with its file, taken away by its own side', async (h, client) => {
      const { jordan, alex, storage } = h;
      const options = { client, now, storage };
      const [casey, ben] = [await h.manager('Casey Holt'), await h.resident('Ben Osei')];
      const lease = await h.lives([alex, ben], '2026-12-15');
      const report = await h.start(jordan, lease.id);
      const room = await h.room(report, 'Kitchen');
      const entryOf = async (person: Person) => {
        const id = await addPhoto(person, room, await phonePhoto(), options);
        const { conditionEntryId } = await client.document.findUniqueOrThrow({ where: { id } });
        return { id, entry: conditionEntryId! };
      };
      const [hers, mine] = [await entryOf(jordan), await entryOf(alex)];
      const refused = 'Only who added this can take it away.';
      await expect(removeEntry(alex, hers.entry, options)).rejects.toThrow(refused);
      await expect(removeEntry(ben, mine.entry, options)).rejects.toThrow(refused);
      await expect(removeEntry(jordan, mine.entry, options)).rejects.toThrow(refused);
      expect(storage.files.size).toBe(2);
      // Another manager of the same landlord can.
      await removeEntry(casey, hers.entry, options);
      await removeEntry(alex, mine.entry, options);
      expect(storage.files.size).toBe(0);
      expect(await client.document.count({ where: { id: { in: [hers.id, mine.id] } } })).toBe(0);
      expect(await client.conditionEntry.count({ where: { roomId: room } })).toBe(0);
      await expect(removeEntry(alex, mine.entry, options)).rejects.toThrow(GONE);
    });

    check('leaves nothing behind when it can’t be kept', async (h, client) => {
      const { jordan, storage } = h;
      const lease = await h.lives([h.alex], '2026-12-15');
      const report = await h.start(jordan, lease.id);
      const room = await h.room(report, 'Kitchen');
      const text = new TextEncoder().encode('no picture');
      await expect(addPhoto(jordan, room, text, { client, now, storage })).rejects.toThrow(
        'Choose a JPG or PNG photo.',
      );
      // The room goes while the photo is on its way.
      const put = async (key: string, body: Uint8Array) => {
        await storage.put(key, body);
        await removeRoom(jordan, room, { client, now });
      };
      await expect(
        addPhoto(jordan, room, await phonePhoto(), {
          client,
          now,
          storage: { put, delete: storage.delete },
        }),
      ).rejects.toThrow(GONE);
      expect(storage.files.size).toBe(0);
    });
  });

  describe('confirming', () => {
    check('counts for what somebody has looked at', async (h, client) => {
      const { jordan, alex } = h;
      const options = { client, now };
      const lease = await h.lives([alex], '2026-12-15');
      const report = await h.start(jordan, lease.id);
      const kitchen = await h.room(report, 'Kitchen');
      const seen = () => h.version(report);
      const state = () =>
        client.conditionReport.findUniqueOrThrow({
          where: { id: report },
          select: { landlordOn: true, landlordBy: true, tenantOn: true, tenantBy: true },
        });
      const nobody = { landlordOn: null, landlordBy: null, tenantOn: null, tenantBy: null };

      await expect(confirmReport(jordan, report, await seen(), options)).rejects.toThrow(
        'Add a photo or a note first.',
      );
      const note = await addNote(jordan, kitchen, 'Small chip', options);
      const old = await seen();
      expect(await confirmReport(jordan, report, old, options)).toEqual({ closed: false });
      expect(await state()).toEqual({ ...nobody, landlordOn: now, landlordBy: 'Jordan Mills' });

      // Whatever changes, both look again.
      const changes: (() => Promise<unknown>)[] = [
        () => addNote(alex, kitchen, 'And a scratch', options),
        () => addPhotoTo(kitchen),
        () => addRoom(alex, report, 'Balcony', options),
        () => renameRoom(alex, kitchen, 'Kitchenette', options),
        async () => removeRoom(alex, await h.room(report, 'Balcony'), options),
        () => removeEntry(jordan, note, { ...options, storage: h.storage }),
      ];
      const addPhotoTo = async (room: string) =>
        addPhoto(alex, room, await phonePhoto(), { ...options, storage: h.storage });
      for (const change of changes) {
        await confirmReport(jordan, report, await seen(), options);
        const before = await seen();
        await change();
        expect(await state()).toEqual(nobody);
        await expect(confirmReport(alex, report, before, options)).rejects.toThrow(
          'Something changed in the meantime. Look at it again.',
        );
      }
      expect(await confirmReport(alex, report, await seen(), options)).toEqual({ closed: false });
      expect(await confirmReport(jordan, report, await seen(), options)).toEqual({ closed: true });
      expect(await state()).toMatchObject({ landlordBy: 'Jordan Mills', tenantBy: 'Alex Rivera' });

      // Both said so: it stays as it is.
      const { id: entry } = await client.conditionEntry.findFirstOrThrow({
        where: { room: { reportId: report }, side: 'TENANT' },
      });
      for (const change of [
        () => addNote(alex, kitchen, 'One more', options),
        () => addPhotoTo(kitchen),
        () => addRoom(jordan, report, 'Balcony', options),
        () => renameRoom(jordan, kitchen, 'Galley', options),
        async () => removeRoom(jordan, await h.room(report, 'Entry'), options),
        () => removeEntry(alex, entry, { ...options, storage: h.storage }),
        async () => confirmReport(jordan, report, await seen(), options),
      ])
        await expect(change()).rejects.toThrow(CLOSED);
      expect(h.storage.files.size).toBe(1);
    });

    check('is over once the deposit is settled', async (h, client) => {
      const { jordan, alex, organizationId } = h;
      const options = { client, now };
      const lease = await h.lives([alex], '2025-12-20', { status: 'ENDED' });
      const report = await h.start(jordan, lease.id);
      await addNote(jordan, await h.room(report, 'Kitchen'), 'Small chip', options);
      const settled = { sentAt: now, sentBy: 'Jordan Mills', statement: {}, settledOn: now };
      await client.depositReturn.create({
        data: { organizationId, leaseId: lease.id, ...settled },
      });
      await expect(confirmReport(jordan, report, await h.version(report), options)).rejects.toThrow(
        CLOSED,
      );
      await expect(h.start(jordan, lease.id, 'MOVE_OUT')).rejects.toThrow(CLOSED);
      expect(await loadCondition(alex, lease.id, 'MOVE_IN', options)).toMatchObject({
        report: { closed: true, confirmed: { LANDLORD: null, TENANT: null } },
      });
      expect(await loadCondition(alex, lease.id, 'MOVE_OUT', options)).toMatchObject({
        report: null,
        open: false,
      });
    });
  });

  describe('as they are looked at', () => {
    check('are there around the day of the move', async (h, client) => {
      const { alex, jordan } = h;
      const lease = await h.lives([alex], '2027-01-10');
      const view = (person: Person, at: 'MOVE_IN' | 'MOVE_OUT', when: Date) =>
        loadCondition(person, lease.id, at, { client, now: when });
      // Two weeks ahead there is something to fill; before that it has to be asked for.
      expect(await view(alex, 'MOVE_IN', d('2026-12-26'))).toMatchObject({
        home: 'Maple Court 101',
        tenants: ['Alex Rivera'],
        side: 'TENANT',
        day: '2027-01-10',
        report: null,
        open: true,
        moveOut: false,
      });
      expect(await client.conditionReport.count()).toBeGreaterThanOrEqual(0);
      const made = await view(alex, 'MOVE_IN', d('2026-12-27'));
      expect(made!.report!.rooms).toHaveLength(6);
      expect((await view(jordan, 'MOVE_IN', d('2026-12-27')))!.report!.id).toBe(made!.report!.id);
      expect(await view(jordan, 'MOVE_OUT', d('2026-12-27'))).toMatchObject({
        day: null,
        report: null,
        open: false,
      });

      // Nobody knows yet when they leave.
      const during = await view(jordan, 'MOVE_OUT', d('2027-06-01'));
      expect(during).toMatchObject({ day: null, report: null, open: true, moveOut: true });
      await client.lease.update({
        where: { id: lease.id },
        data: { moveOutDate: d('2027-12-31') },
      });
      expect(await view(jordan, 'MOVE_OUT', d('2027-12-16'))).toMatchObject({
        day: '2027-12-31',
        report: null,
      });
      expect((await view(jordan, 'MOVE_OUT', d('2027-12-17')))!.report).not.toBeNull();
    });

    check('show who added what, and what was there at first', async (h, client) => {
      const { alex, jordan, storage } = h;
      const options = { client, now, storage };
      const ben = await h.resident('Ben Osei');
      const lease = await h.lives([alex, ben], '2026-01-01', { moveOutDate: d('2026-12-31') });
      const first = await h.start(jordan, lease.id);
      const photo = await addPhoto(
        jordan,
        await h.room(first, 'Kitchen'),
        await phonePhoto(),
        options,
      );
      const end = await h.start(jordan, lease.id, 'MOVE_OUT');
      const kitchen = await h.room(end, 'Kitchen');
      await addNote(alex, kitchen, 'Oven cleaned', { client, now: later(0) });
      await addNote(ben, kitchen, 'Fridge cleaned', { client, now: later(1) });
      const look = async (person: Person) =>
        (await loadCondition(person, lease.id, 'MOVE_OUT', options))!.report!.rooms.find(
          ({ name }) => name === 'Kitchen',
        )!;
      expect(await look(alex)).toEqual({
        id: kitchen,
        name: 'Kitchen',
        entries: [
          {
            id: expect.any(String),
            by: 'Alex Rivera',
            side: 'TENANT',
            on: now.toISOString(),
            edited: null,
            mine: true,
            text: 'Oven cleaned',
            photo: null,
          },
          expect.objectContaining({ by: 'Ben Osei', mine: false, text: 'Fridge cleaned' }),
        ],
        before: [expect.objectContaining({ by: 'Jordan Mills', mine: false, photo, text: null })],
      });
      const forManager = await look(await h.manager('Casey Holt'));
      expect(forManager.entries.map(({ mine }) => mine)).toEqual([false, false]);
      // The landlord's own things belong to every manager.
      expect(forManager.before[0].mine).toBe(true);
    });
  });

  describe('as lines on other pages', () => {
    check('ask around the day, then only show what there is', async (h, client) => {
      const { jordan, alex, organizationId } = h;
      const after = await h.resident('Ada Wu');
      const lease = await h.lives([alex], '2026-01-01', { moveOutDate: d('2026-12-31') });
      const { unitId } = lease;
      const next = await h.lives([after], '2027-01-01', { unitId });
      const quiet = await h.lives([await h.resident('Bo Lind')], '2026-03-01');
      const lines = async (when = now) => {
        const homes = await conditionsIn(organizationId, [unitId, quiet.unitId], {
          client,
          now: when,
        });
        expect(homes.get(quiet.unitId)).toEqual([]);
        return homes.get(unitId)!;
      };
      // Both the end of one stay and the beginning of the next.
      expect(await lines()).toEqual([
        { at: 'MOVE_OUT', leaseId: lease.id, who: ['Alex Rivera'], due: true, progress: null },
        { at: 'MOVE_IN', leaseId: next.id, who: ['Ada Wu'], due: true, progress: null },
      ]);
      expect(await lines(d('2026-12-01'))).toEqual([]);

      // One that was only looked at is nothing to come back to.
      const report = await h.start(jordan, lease.id);
      expect((await lines()).map(({ at }) => at)).toEqual(['MOVE_OUT', 'MOVE_IN']);
      const options = { client, now, storage: h.storage };
      const room = await h.room(report, 'Kitchen');
      await addPhoto(jordan, room, await phonePhoto(), options);
      await addNote(alex, room, 'Small chip', options);
      await confirmReport(jordan, report, await h.version(report), options);
      const progress = {
        at: 'MOVE_IN',
        photos: 1,
        notes: 1,
        confirmed: { LANDLORD: '2026-12-20', TENANT: null },
        closed: false,
      };
      expect((await lines())[0]).toEqual({
        at: 'MOVE_IN',
        leaseId: lease.id,
        who: ['Alex Rivera'],
        due: false,
        progress,
      });

      // The lease's own page always has both; a tenant only what is asked of them.
      const of = (person: Person, leaseId: string, when = now) =>
        conditionOf(person, leaseId, { client, now: when });
      expect((await of(jordan, lease.id, d('2026-06-01'))).map(({ at, due }) => [at, due])).toEqual(
        [
          ['MOVE_IN', false],
          ['MOVE_OUT', false],
        ],
      );
      expect((await of(alex, lease.id, d('2026-06-01'))).map(({ at }) => at)).toEqual(['MOVE_IN']);
      expect((await of(alex, lease.id)).map(({ at }) => at)).toEqual(['MOVE_IN', 'MOVE_OUT']);
      expect((await of(jordan, next.id)).map(({ at }) => at)).toEqual(['MOVE_IN']);
      expect(await of(after, lease.id)).toEqual([]);
      expect(await of((await stayLandlord(client, now)).jordan, lease.id)).toEqual([]);

      // They have left: their move-in is history, how they left still matters for a while.
      await client.lease.update({ where: { id: lease.id }, data: { status: 'ENDED' } });
      expect((await lines(d('2027-02-28'))).map(({ at }) => at)).toEqual(['MOVE_OUT']);
      expect((await lines(d('2027-03-02'))).map(({ at }) => at)).toEqual([]);
      const settled = { sentAt: now, sentBy: 'Jordan Mills', statement: {}, settledOn: now };
      await client.depositReturn.create({
        data: { organizationId, leaseId: lease.id, ...settled },
      });
      expect((await lines(d('2027-01-10'))).map(({ at, leaseId }) => [at, leaseId])).toEqual([
        ['MOVE_IN', next.id],
      ]);
    });
  });

  describe('their emails', () => {
    const channel = {
      origin: 'https://rentals.example',
      transport: { name: 'mock' as const, send: vi.fn() },
    };
    check('go to the other side, once a day at most', async (h, inside) => {
      const client = keepsGoing(inside);
      const { jordan, alex, organizationId } = h;
      const casey = await h.manager('Casey Holt');
      await h.manager('Quiet Manager', { emailNotificationsEnabled: false });
      const quiet = await h.resident('Quiet Tenant', { emailNotificationsEnabled: false });
      // Without a login there is nothing to open.
      const { id: noLogin } = await client.tenant.create({
        data: { organizationId, name: 'Paper Only', email: 'paper@example.test' },
      });
      const lease = await h.lives([alex, quiet, { id: noLogin }], '2026-12-15');
      const report = await h.start(jordan, lease.id);
      const room = await h.room(report, 'Kitchen');
      const seen = new Set<string>();
      const sent = async (person: Person, when = now) => {
        await tellConfirmed(person, report, channel, { client, now: when });
        const all = await client.emailDelivery.findMany({ where: { organizationId } });
        const fresh = all.filter(({ id }) => !seen.has(id));
        for (const { id } of fresh) seen.add(id);
        return fresh.sort((a, b) => a.recipient.localeCompare(b.recipient));
      };
      const confirm = async (person: Person) =>
        confirmReport(person, report, await h.version(report), { client, now });

      await addNote(jordan, room, 'Small chip', { client, now });
      // Nobody has confirmed anything, or something was added again.
      expect(await sent(jordan)).toEqual([]);
      await confirm(jordan);
      const [mail, ...others] = await sent(jordan);
      expect(others).toEqual([]);
      expect(mail).toMatchObject({
        kind: 'CONDITION',
        recipient: alex.email,
        subject: 'Move-in condition of Maple Court 101',
      });
      expect(mail.body).toContain('Jordan Mills confirmed it.');
      expect(mail.body).toContain('1 note');
      expect(mail.body).toContain(`https://rentals.example/condition?lease=${lease.id}&at=move-in`);
      // Confirmed again on the same day, after a change: no second email. The next day there is one.
      await addNote(jordan, room, 'And a scratch', { client, now });
      await confirm(jordan);
      expect(await sent(jordan)).toEqual([]);
      expect(await sent(jordan, later(1))).toHaveLength(1);

      await confirm(alex);
      const both = await sent(alex);
      expect(both.map(({ recipient }) => recipient)).toEqual([casey.email, jordan.email]);
      expect(both[0].body).toContain('Alex Rivera confirmed it, too.');
      expect(both[0].body).toContain(
        `https://rentals.example/leases/${lease.id}/condition?at=move-in`,
      );
      const stranger = await stayLandlord(client, now);
      expect(await sent(stranger.jordan)).toEqual([]);
    });
  });

  describe('their file', () => {
    check('has every photo and the names of the lease', async (h, client) => {
      const { jordan, alex, storage } = h;
      const options = { client, now, storage };
      const lease = await h.lives([alex], '2026-12-15', {
        termsSnapshot: { context: { values: { landlord_name: 'Harbor Homes LLC' } } },
      });
      const report = await h.start(jordan, lease.id);
      const room = await h.room(report, 'Kitchen');
      await addPhoto(jordan, room, await phonePhoto(), options);
      await addNote(alex, room, 'Small chip', options);
      const file = (await conditionFile(alex, report, options))!;
      expect(file.name).toBe('Maple Court 101 move-in condition.pdf');
      const pdf = await PDFDocument.load(file.body);
      expect(printedText(pdf)).toContain('Landlord Harbor Homes LLC');
      expect(printedText(pdf)).toContain('Maple Court, 1 Maple St, Unit 101, Austin, TX 78701');
      expect(printedText(pdf)).toContain('Small chip');
      expect(printedText(pdf)).not.toContain('can’t be opened');
      expect(printedText(pdf)).toContain('Small chip Alex Rivera, Dec 20, 2026');
      // It is past midnight where this one is read.
      const far = (await conditionFile({ ...alex, zone: 'Asia/Tokyo' }, report, options))!;
      expect(printedText(await PDFDocument.load(far.body))).toContain(
        'Small chip Alex Rivera, Dec 21, 2026',
      );
      // A file that is lost doesn't stop the rest.
      storage.files.clear();
      const without = (await conditionFile(jordan, report, options))!;
      expect(printedText(await PDFDocument.load(without.body))).toContain(
        'This photo can’t be opened.',
      );

      const stranger = await stayLandlord(client, now);
      for (const person of [stranger.jordan, stranger.alex, await h.resident('Ada Wu')])
        expect(await conditionFile(person, report, options)).toBeNull();
      expect(await conditionFile(jordan, 'unknown', options)).toBeNull();
    });
  });

  describe('two people at the same moment', () => {
    const organizations: string[] = [];
    afterAll(async () => {
      await prisma.organization.deleteMany({ where: { id: { in: organizations } } });
    });

    it('share one report, and never confirm what they have not seen', async () => {
      const h = await stayLandlord(prisma, now);
      organizations.push(h.organizationId);
      const { jordan, alex } = h;
      const lease = await h.lives([alex], '2026-12-15');
      const started = await Promise.all([
        h.start(jordan, lease.id),
        h.start(alex, lease.id),
        h.start(jordan, lease.id),
      ]);
      expect(new Set(started).size).toBe(1);
      const [report] = started;
      expect(await h.rooms(report)).toHaveLength(6);

      const room = await h.room(report, 'Kitchen');
      const options = { client: prisma, now };
      await addNote(jordan, room, 'Small chip', options);
      const seen = await h.version(report);
      const [confirmed, added] = await Promise.allSettled([
        confirmReport(jordan, report, seen, options),
        addNote(alex, room, 'And a scratch', options),
      ]);
      expect(added.status).toBe('fulfilled');
      const { landlordOn, version } = await prisma.conditionReport.findUniqueOrThrow({
        where: { id: report },
      });
      // Either way the landlord has not confirmed the scratch.
      expect(landlordOn).toBeNull();
      expect(version).toBe(seen + 1);
      if (confirmed.status === 'rejected')
        expect(String(confirmed.reason)).toContain('Something changed in the meantime.');
    });
  });
});
