import type { PrismaClient } from '@prisma/client';
import { PDFDocument } from 'pdf-lib';
import { afterAll, describe, expect, it, vi } from 'vitest';
import type { Person } from '@/lib/auth/person';
import type { At } from '@/lib/condition/core';
import { conditionOf, conditionsIn, loadCondition } from '@/lib/condition/load';
import { tellConfirmed, tellSigned } from '@/lib/condition/news';
import { conditionFile } from '@/lib/condition/pdf';
import {
  addNote,
  addPhoto,
  addRoom,
  changeNote,
  confirmReport,
  moveEntry,
  moveRoom,
  notOnPaper,
  removeEntry,
  removeRoom,
  saveDay,
  signedOnPaper,
} from '@/lib/condition/store';
import { connect } from '@/lib/db/connect';
import { printedText } from '../support/pdf';
import { d } from './landlord';
import { keepsGoing, rolledBack } from './rolled-back';
import { phonePhoto, stayLandlord, type StayLandlord } from './stay-landlord';
import { inside, whileOpen } from './while-open';

const now = new Date('2026-12-20T15:00:00Z');
const later = (days: number) => new Date(now.getTime() + days * 86_400_000);
const GONE = 'This is gone. Reload the page.';
const CLOSED = 'This is confirmed. It can’t change any more.';
const CHANGED = 'Something changed in the meantime. Look at it again.';

/** A report with one note of the landlord's in its kitchen. */
async function filled(h: StayLandlord, client: PrismaClient, at: At = 'MOVE_IN') {
  const { jordan, alex, organizationId } = h;
  const options = { client, now, storage: h.storage };
  const ben = await h.resident('Ben Osei');
  const lease = await h.lives([alex, ben], '2026-12-15');
  const report = await h.start(jordan, lease.id, at);
  const [kitchen, bedroom] = [await h.room(report, 'Kitchen'), await h.room(report, 'Bedroom')];
  const note = await addNote(jordan, kitchen, 'Small chip', options);
  const settle = () =>
    client.depositReturn.create({
      data: {
        ...{ organizationId, leaseId: lease.id, sentAt: now, sentBy: 'Jordan Mills' },
        ...{ statement: {}, settledOn: now },
      },
    });
  return {
    ...{ options, ben, lease, report, kitchen, bedroom, note, settle },
    entry: (id: string) => client.conditionEntry.findUniqueOrThrow({ where: { id } }),
    /** Who has confirmed it, and what somebody has seen who has it open. */
    state: () =>
      client.conditionReport.findUniqueOrThrow({
        where: { id: report },
        select: {
          ...{ version: true, day: true, landlordOn: true, landlordBy: true },
          ...{ tenantOn: true, tenantBy: true, paperBy: true, paperOn: true },
        },
      }),
    confirm: async (person: Person, when = now) =>
      confirmReport(person, report, await h.version(report), { client, now: when }),
    sign: async (names: string[], day = '2026-12-18', person: Person = jordan, when = now) =>
      signedOnPaper(person, report, await h.version(report), { names, day }, { client, now: when }),
    /** What somebody sees. */
    view: async (person: Person, when = now) =>
      (await loadCondition(person, lease.id, at, { client, now: when }))!,
  };
}
const NOBODY = {
  ...{ landlordOn: null, landlordBy: null, tenantOn: null, tenantBy: null },
  ...{ paperBy: null, paperOn: null },
};

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('a condition report by hand', () => {
  const prisma = connect();
  afterAll(() => prisma.$disconnect());
  type Filled = Awaited<ReturnType<typeof filled>>;
  const check = (
    title: string,
    run: (h: StayLandlord, client: PrismaClient, r: Filled) => Promise<void>,
    at?: At,
  ) =>
    it(title, () =>
      rolledBack(prisma, async (tx) => {
        const client = keepsGoing(tx);
        const h = await stayLandlord(client, now);
        await run(h, client, await filled(h, client, at));
      }),
    );

  describe('a note', () => {
    check('is put right by its own side, and keeps its day', async (h, client, r) => {
      const { jordan, alex } = h;
      const [casey, theirs] = [
        await h.manager('Casey Holt'),
        await addNote(alex, r.kitchen, 'A stain', r.options),
      ];
      await r.confirm(jordan);
      const { version } = await r.state();
      // Any manager can, and what somebody has confirmed has to be looked at again.
      await changeNote(casey, r.note, '  Small   chip\nbeside the sink ', {
        client,
        now: later(2),
      });
      expect(await r.entry(r.note)).toMatchObject({
        ...{ text: 'Small chip\nbeside the sink', by: 'Jordan Mills', byId: jordan.id },
        ...{ createdAt: now, editedAt: later(2), roomId: r.kitchen },
      });
      expect(await r.state()).toMatchObject({ ...NOBODY, version: version + 1 });
      const [first, second] = (await r.view(alex)).report!.rooms.find(
        ({ name }) => name === 'Kitchen',
      )!.entries;
      expect(first).toMatchObject({ on: now.toISOString(), edited: later(2).toISOString() });
      expect(second).toMatchObject({ id: theirs, edited: null, mine: true });

      const refused = 'Only who added this can change it.';
      await expect(changeNote(alex, r.note, 'Large chip', r.options)).rejects.toThrow(refused);
      await expect(changeNote(jordan, theirs, 'No stain', r.options)).rejects.toThrow(refused);
      await expect(changeNote(r.ben, theirs, 'No stain', r.options)).rejects.toThrow(refused);
      await changeNote(alex, theirs, 'Two stains', r.options);
      expect(await r.entry(theirs)).toMatchObject({ text: 'Two stains', by: 'Alex Rivera' });
    });

    check('that says the same again changes nothing', async (h, client, r) => {
      await r.confirm(h.jordan);
      const before = await r.state();
      await changeNote(h.jordan, r.note, ' Small  chip', { client, now: later(1) });
      expect(await r.state()).toEqual(before);
      expect(await r.entry(r.note)).toMatchObject({ editedAt: null });
    });

    check('has the limits of a new one, and a photo has no words', async (h, client, r) => {
      const { jordan } = h;
      const change = (text: string) => changeNote(jordan, r.note, text, r.options);
      await expect(change(' \n ')).rejects.toThrow('Write something first.');
      await expect(change('x'.repeat(1001))).rejects.toThrow('Use up to 1,000 characters.');
      await change('x'.repeat(1000));
      const photo = await addPhoto(jordan, r.kitchen, await phonePhoto(), r.options);
      const { conditionEntryId } = await client.document.findUniqueOrThrow({
        where: { id: photo },
      });
      await expect(changeNote(jordan, conditionEntryId!, 'Sink', r.options)).rejects.toThrow(GONE);
      const stranger = await stayLandlord(client, now);
      await expect(changeNote(stranger.jordan, r.note, 'Mine', r.options)).rejects.toThrow(GONE);
      await expect(changeNote(jordan, 'unknown', 'Mine', r.options)).rejects.toThrow(GONE);
    });
  });

  describe('a photo or a note', () => {
    check(
      'goes into another room with its day, and its file is called so',
      async (h, client, r) => {
        const { jordan, alex, storage } = h;
        const photo = await addPhoto(jordan, r.kitchen, await phonePhoto(), r.options);
        const file = () =>
          client.document.findUniqueOrThrow({
            where: { id: photo },
            select: { name: true, storageKey: true, conditionEntry: true },
          });
        const { conditionEntry, storageKey } = await file();
        await r.confirm(alex);
        const { version } = await r.state();
        await moveEntry(jordan, conditionEntry!.id, r.bedroom, { client, now: later(3) });
        expect(await file()).toEqual({
          ...{ name: 'Move-in Bedroom.jpg', storageKey },
          conditionEntry: { ...conditionEntry, roomId: r.bedroom },
        });
        expect(storage.keys()).toEqual([storageKey]);
        expect(await r.state()).toMatchObject({ ...NOBODY, version: version + 1 });
        await moveEntry(jordan, r.note, r.bedroom, r.options);
        expect(await r.entry(r.note)).toMatchObject({ roomId: r.bedroom, createdAt: now });
        // Nothing is left in the kitchen, so that can go.
        await removeRoom(jordan, r.kitchen, r.options);
      },
    );

    check('that stays where it is changes nothing', async (h, _, r) => {
      await r.confirm(h.jordan);
      const before = await r.state();
      await moveEntry(h.jordan, r.note, r.kitchen, r.options);
      expect(await r.state()).toEqual(before);
    });

    check('goes nowhere else than into a room of its report', async (h, client, r) => {
      const { jordan, alex } = h;
      await client.lease.update({
        where: { id: r.lease.id },
        data: { moveOutDate: d('2026-12-31') },
      });
      const end = await h.start(jordan, r.lease.id, 'MOVE_OUT');
      const other = await stayLandlord(client, now);
      const elsewhere = await other.start(
        other.jordan,
        (await other.lives([other.alex], '2026-12-15')).id,
      );
      for (const room of [
        await h.room(end, 'Kitchen'),
        await other.room(elsewhere, 'Kitchen'),
        'unknown',
      ])
        await expect(moveEntry(jordan, r.note, room, r.options)).rejects.toThrow(GONE);
      const refused = 'Only who added this can move it.';
      await expect(moveEntry(alex, r.note, r.bedroom, r.options)).rejects.toThrow(refused);
      expect(await r.entry(r.note)).toMatchObject({ roomId: r.kitchen });
    });
  });

  describe('a room', () => {
    const names = (rooms: { name: string }[]) => rooms.map(({ name }) => name);
    check('goes up and down, and nobody has to look again', async (h, client, r) => {
      const { jordan, alex, report } = { ...h, report: r.report };
      // Another home has the same rooms.
      const other = await h.lives([await h.resident('Cara Diaz')], '2026-12-15');
      const theirs = await h.start(jordan, other.id, 'MOVE_IN');
      const rooms = await h.rooms(theirs);
      await r.confirm(alex);
      const before = await r.state();
      const order = async () => names(await h.rooms(report));
      expect(await order()).toEqual([
        ...['Entry', 'Living room', 'Kitchen', 'Bedroom', 'Bathroom', 'Keys and meters'],
      ]);
      await moveRoom(jordan, r.kitchen, 'up', r.options);
      await moveRoom(jordan, r.kitchen, 'up', r.options);
      await moveRoom(alex, await h.room(report, 'Entry'), 'down', r.options);
      const wanted = ['Kitchen', 'Living room', 'Entry', 'Bedroom', 'Bathroom', 'Keys and meters'];
      expect(await order()).toEqual(wanted);
      expect((await r.view(alex)).report!.rooms.map(({ name }) => name)).toEqual(wanted);
      // At either end there is no further place.
      await moveRoom(jordan, r.kitchen, 'up', r.options);
      await moveRoom(jordan, await h.room(report, 'Keys and meters'), 'down', r.options);
      expect(await order()).toEqual(wanted);
      expect(await r.state()).toEqual(before);
      // A new one still comes last.
      await addRoom(jordan, report, 'Balcony', r.options);
      expect((await order()).at(-1)).toBe('Balcony');
      expect(await h.rooms(theirs)).toEqual(rooms);
    });

    check('finds its place also where two share a number', async (h, client, r) => {
      const { jordan } = h;
      await client.conditionRoom.updateMany({
        where: { reportId: r.report },
        data: { position: 3 },
      });
      for (const [at, room] of (await h.rooms(r.report)).entries())
        await client.conditionRoom.update({
          where: { id: room.id },
          data: { createdAt: later(at) },
        });
      const order = names(await h.rooms(r.report));
      const second = await h.room(r.report, order[1]);
      await moveRoom(jordan, second, 'up', r.options);
      const rooms = await h.rooms(r.report);
      expect(names(rooms)).toEqual([order[1], order[0], ...order.slice(2)]);
      expect(rooms.map(({ position }) => position)).toEqual(rooms.map((_, index) => index));
      const stranger = await stayLandlord(client, now);
      await expect(moveRoom(stranger.jordan, second, 'down', r.options)).rejects.toThrow(GONE);
    });
  });

  describe('its day', () => {
    check('can be another than the lease’s, until it is taken out again', async (h, client, r) => {
      const { jordan, alex } = h;
      const save = (day: string, person: Person = jordan) =>
        saveDay(person, r.report, day, r.options);
      await r.confirm(alex);
      const { version } = await r.state();
      await save('2026-12-17');
      expect(await r.state()).toMatchObject({
        ...NOBODY,
        ...{ day: d('2026-12-17'), version: version + 1 },
      });
      expect(await r.view(alex)).toMatchObject({ day: '2026-12-17', usual: '2026-12-15' });
      // The same again changes nothing.
      await r.confirm(alex);
      const same = await r.state();
      await save('2026-12-17');
      expect(await r.state()).toEqual(same);
      await save('2026-12-15');
      expect(await r.state()).toMatchObject({ day: null, tenantOn: null });
      await save('2026-12-14');
      await save('');
      expect(await r.state()).toMatchObject({ day: null });
      expect(await r.view(alex)).toMatchObject({ day: '2026-12-15', usual: '2026-12-15' });
      await expect(save('2026-12-17', alex)).rejects.toThrow(GONE);
      const stranger = await stayLandlord(client, now);
      await expect(save('2026-12-17', stranger.jordan)).rejects.toThrow(GONE);
    });

    check('is a day somebody can have moved in on', async (h, client, r) => {
      const { jordan } = h;
      const save = (day: string) => saveDay(jordan, r.report, day, r.options);
      for (const day of ['soon', '2026-02-30', '1999-12-31', '12/17/2026'])
        await expect(save(day)).rejects.toThrow('Enter a valid date.');
      await expect(save('2027-12-22')).rejects.toThrow('This date is too far ahead.');
      await save('2027-12-21');
      // Before they leave.
      await client.lease.update({
        where: { id: r.lease.id },
        data: { moveOutDate: d('2027-03-31') },
      });
      const after = 'This is after they moved out.';
      await expect(save('2027-04-01')).rejects.toThrow(after);
      await save('2027-03-31');
      // What was typed for the end counts for more than what the lease says.
      const end = await h.start(jordan, r.lease.id, 'MOVE_OUT', d('2027-03-20'));
      const options = { client, now: d('2027-03-20') };
      await expect(saveDay(jordan, end, '2027-03-30', options)).rejects.toThrow(
        'This is before they moved in.',
      );
      await saveDay(jordan, r.report, '2026-12-16', options);
      await saveDay(jordan, end, '2027-03-15', options);
      await expect(saveDay(jordan, r.report, '2027-03-16', options)).rejects.toThrow(after);
      await expect(saveDay(jordan, end, '2026-12-15', options)).rejects.toThrow(
        'This is before they moved in.',
      );
    });

    check('of a lease still to come can be as far ahead as that', async (h, client) => {
      const { jordan } = h;
      const lease = await h.lives([await h.resident('Ada Wu')], '2028-06-01');
      const report = await h.start(jordan, lease.id);
      const save = (day: string) => saveDay(jordan, report, day, { client, now });
      await save('2028-06-03');
      await expect(save('2029-06-03')).rejects.toThrow('This date is too far ahead.');
    });

    check('says when the report is asked for', async (h, client, r) => {
      const { jordan, organizationId } = h;
      const { id, unitId } = r.lease;
      const due = async (day: string) => {
        const options = { client, now: d(day) };
        const [there] = (await conditionsIn(organizationId, [unitId], options)).get(unitId)!;
        const [own] = await conditionOf(jordan, id, options);
        expect(own.due).toBe(there.due);
        return there.due;
      };
      // For 30 days after the lease began.
      expect([await due('2027-01-14'), await due('2027-01-15')]).toEqual([true, false]);
      await saveDay(jordan, r.report, '2026-12-25', r.options);
      expect([await due('2027-01-24'), await due('2027-01-25')]).toEqual([true, false]);
    });

    check('stands in its file', async (h, _, r) => {
      await saveDay(h.jordan, r.report, '2026-12-17', r.options);
      const { body } = (await conditionFile(h.alex, r.report, r.options))!;
      const text = printedText(await PDFDocument.load(body));
      expect(text).toContain('December 17, 2026');
      expect(text).not.toContain('December 15, 2026');
    });
  });

  describe('a signature on paper', () => {
    const paper = { tenantOn: new Date('2026-12-18T12:00:00Z'), paperBy: 'Jordan Mills' };

    check('is written down with its day, and by whom', async (h, client, r) => {
      const { jordan, alex } = h;
      const { version } = await r.state();
      // In the order the page has them, and only those who live there.
      const both = [alex, r.ben].sort((a, b) => (a.id < b.id ? -1 : 1)).map(({ name }) => name);
      await r.sign(['Ben Osei', 'Alex Rivera', 'Somebody Else']);
      expect(await r.state()).toEqual({
        ...{ version, day: null, landlordOn: null, landlordBy: null },
        ...{ ...paper, paperOn: now, tenantBy: both.join(' and ') },
      });
      expect((await r.view(alex)).report!.confirmed).toEqual({
        LANDLORD: null,
        TENANT: {
          ...{ on: '2026-12-18T12:00:00.000Z', by: both.join(' and ') },
          paper: { by: 'Jordan Mills', on: now.toISOString() },
        },
      });
      // Written down wrong, it is put right in the same way.
      const casey = await h.manager('Casey Holt');
      await r.sign(['Alex Rivera'], '2026-12-20', casey, later(0));
      expect(await r.state()).toMatchObject({
        ...{ tenantBy: 'Alex Rivera', tenantOn: now, paperBy: 'Casey Holt', paperOn: now },
      });
      expect(await conditionOf(jordan, r.lease.id, { client, now })).toMatchObject([
        { at: 'MOVE_IN', progress: { confirmed: { TENANT: '2026-12-20' }, closed: false } },
        { at: 'MOVE_OUT' },
      ]);
      // Eight in the evening in Chicago, where the 20th is still today.
      const evening = new Date('2026-12-21T02:00:00Z');
      await r.sign(['Ben Osei'], '2026-12-20', { ...casey, zone: 'America/Chicago' }, evening);
      expect((await r.state()).tenantOn).toEqual(evening);
    });

    check('needs a name, a day and something to sign', async (h, client, r) => {
      const { jordan, alex, report } = { ...h, report: r.report };
      await expect(r.sign([])).rejects.toThrow('Choose who signed.');
      await expect(r.sign(['Somebody Else'])).rejects.toThrow('Choose who signed.');
      for (const day of ['', 'today', '1999-01-01'])
        await expect(r.sign(['Alex Rivera'], day)).rejects.toThrow('Enter a valid date.');
      await expect(r.sign(['Alex Rivera'], '2026-12-22')).rejects.toThrow(
        'This date is in the future.',
      );
      // Further east it is tomorrow already.
      await r.sign(['Alex Rivera'], '2026-12-21');
      expect((await r.state()).tenantOn).toEqual(now);
      await expect(r.sign(['Alex Rivera'], '2026-12-18', alex)).rejects.toThrow(GONE);
      const stranger = await stayLandlord(client, now);
      await expect(r.sign(['Alex Rivera'], '2026-12-18', stranger.jordan)).rejects.toThrow(GONE);
      const seen = await h.version(report);
      await addNote(alex, r.kitchen, 'A stain', r.options);
      const signed = { names: ['Alex Rivera'], day: '2026-12-18' };
      await expect(signedOnPaper(jordan, report, seen, signed, r.options)).rejects.toThrow(CHANGED);
      const empty = await h.start(jordan, (await h.lives([alex], '2026-12-18')).id);
      await expect(
        signedOnPaper(jordan, empty, await h.version(empty), signed, r.options),
      ).rejects.toThrow('Add a photo or a note first.');
    });

    check('of those who move out is from whoever is there at the end', async (h, client, r) => {
      const { jordan, alex } = h;
      const { unitId } = r.lease;
      const past = await h.lives([alex, r.ben], '2024-12-01', { unitId: undefined });
      await client.lease.update({ where: { id: past.id }, data: { status: 'ENDED' } });
      const last = await h.lives([r.ben], '2025-12-01', { unitId: past.unitId });
      expect(last.unitId).not.toBe(unitId);
      const end = await h.start(jordan, last.id, 'MOVE_OUT');
      await addNote(jordan, await h.room(end, 'Kitchen'), 'Oven cleaned', r.options);
      const sign = async (name: string) =>
        signedOnPaper(
          jordan,
          end,
          await h.version(end),
          { names: [name], day: '2026-12-18' },
          r.options,
        );
      await expect(sign('Alex Rivera')).rejects.toThrow('Choose who signed.');
      await sign('Ben Osei');
    });

    check('with the landlord’s word closes it for the landlord only', async (h, client, r) => {
      const { jordan, alex } = h;
      await r.sign(['Alex Rivera']);
      expect(await r.confirm(jordan)).toEqual({ closed: true });
      expect((await r.view(jordan)).report).toMatchObject({ closed: true, settled: false });
      expect((await r.view(alex)).report).toMatchObject({ closed: false, settled: false });
      await expect(changeNote(jordan, r.note, 'Large chip', r.options)).rejects.toThrow(CLOSED);
      await expect(moveRoom(jordan, r.kitchen, 'up', r.options)).rejects.toThrow(CLOSED);
      await expect(moveEntry(jordan, r.note, r.bedroom, r.options)).rejects.toThrow(CLOSED);
      await expect(saveDay(jordan, r.report, '2026-12-16', r.options)).rejects.toThrow(CLOSED);
      await expect(removeEntry(jordan, r.note, r.options)).rejects.toThrow(CLOSED);
      await expect(r.sign(['Ben Osei'])).rejects.toThrow(CLOSED);
      expect((await conditionOf(jordan, r.lease.id, { client, now }))[0].progress).toMatchObject({
        closed: true,
      });
      // A tenant who misses something still adds it. Then nobody has confirmed it as it is now.
      await addNote(alex, r.kitchen, 'A stain', r.options);
      expect(await r.state()).toMatchObject(NOBODY);
    });

    check('gives way to a tenant’s own word', async (h, _, r) => {
      const { jordan, alex } = h;
      await r.sign(['Alex Rivera', 'Ben Osei']);
      await r.confirm(jordan);
      expect(await r.confirm(alex, later(1))).toEqual({ closed: true });
      const own = { tenantOn: later(1), tenantBy: 'Alex Rivera', paperBy: null, paperOn: null };
      expect(await r.state()).toMatchObject({ ...own, landlordOn: now });
      expect((await r.view(alex)).report).toMatchObject({ closed: true });
      expect((await r.view(alex)).report!.confirmed.TENANT).toEqual({
        ...{ on: later(1).toISOString(), by: 'Alex Rivera' },
      });
      await expect(notOnPaper(jordan, r.report, r.options)).rejects.toThrow(GONE);
    });

    check('isn’t written over what a tenant has confirmed', async (h, _, r) => {
      await r.confirm(h.alex);
      const before = await r.state();
      await expect(r.sign(['Ben Osei'])).rejects.toThrow('Alex Rivera has confirmed it already.');
      expect(await r.state()).toEqual(before);
    });

    check('is taken back until the deposit is settled', async (h, client, r) => {
      const { jordan, alex, report } = { ...h, report: r.report };
      const take = (person: Person) => notOnPaper(person, report, r.options);
      await expect(take(jordan)).rejects.toThrow(GONE);
      await r.sign(['Alex Rivera']);
      await r.confirm(jordan);
      await expect(take(alex)).rejects.toThrow(GONE);
      const stranger = await stayLandlord(client, now);
      await expect(take(stranger.jordan)).rejects.toThrow(GONE);
      const { version } = await r.state();
      await take(jordan);
      // The landlord's own word stays.
      expect(await r.state()).toMatchObject({
        ...NOBODY,
        ...{ landlordOn: now, landlordBy: 'Jordan Mills', version },
      });
      await changeNote(jordan, r.note, 'Large chip', r.options);

      await r.sign(['Alex Rivera']);
      await r.settle();
      await expect(take(jordan)).rejects.toThrow(CLOSED);
      await expect(r.sign(['Ben Osei'])).rejects.toThrow(CLOSED);
      for (const person of [jordan, alex])
        expect((await r.view(person)).report).toMatchObject({ closed: true, settled: true });
    });

    check('stands in its file as what it is', async (h, _, r) => {
      await changeNote(h.jordan, r.note, 'Large chip', { ...r.options, now: later(1) });
      await r.sign(['Alex Rivera']);
      const { body } = (await conditionFile(h.jordan, r.report, r.options))!;
      const text = printedText(await PDFDocument.load(body));
      expect(text).toContain('Jordan Mills, Dec 20, 2026, edited Dec 21, 2026');
      expect(text).toContain('Alex Rivera Tenant, on paper, December 18, 2026');
      expect(text).toContain('Recorded by Jordan Mills, December 20, 2026, 15:00:00 UTC');
    });
  });

  describe('its emails', () => {
    const channel = {
      origin: 'https://rentals.example',
      transport: { name: 'mock' as const, send: vi.fn() },
    };
    check('tell the tenants what was written down about them', async (h, client, r) => {
      const { jordan, alex, organizationId } = h;
      const casey = await h.manager('Casey Holt');
      const seen = new Set<string>();
      const fresh = async (tell: Promise<void>) => {
        await tell;
        const all = await client.emailDelivery.findMany({ where: { organizationId } });
        const found = all.filter(({ id }) => !seen.has(id));
        for (const { id } of found) seen.add(id);
        return found.sort((a, b) => a.recipient.localeCompare(b.recipient));
      };
      const signed = (when = now) =>
        fresh(tellSigned(jordan, r.report, channel, { client, now: when }));
      const confirmed = (person: Person) =>
        fresh(tellConfirmed(person, r.report, channel, { client, now }));

      // Nothing was written down, or it was taken back in the meantime.
      expect(await signed()).toEqual([]);
      await r.sign(['Alex Rivera']);
      const mails = await signed();
      expect(mails.map(({ recipient }) => recipient)).toEqual([alex.email, r.ben.email]);
      expect(mails[0]).toMatchObject({
        ...{ kind: 'CONDITION', subject: 'Move-in condition of Maple Court 101' },
        eventKey: `condition:${r.report}:paper:2026-12-20`,
      });
      expect(mails[0].body).toContain(
        'Jordan Mills wrote down that Alex Rivera signed it on December 18, 2026.',
      );
      expect(mails[0].body).toContain(
        `https://rentals.example/condition?lease=${r.lease.id}&at=move-in`,
      );
      // Put right on the same day: one email is enough. On another day there is one more.
      expect(await signed()).toEqual([]);
      expect(await signed(later(1))).toHaveLength(2);
      // Whoever has signed has nothing left to confirm.
      await r.confirm(jordan);
      expect(await confirmed(jordan)).toEqual([]);
      // Their own word goes to the landlord as ever.
      await r.confirm(alex);
      expect(await signed(later(2))).toEqual([]);
      const own = await confirmed(alex);
      expect(own.map(({ recipient }) => recipient)).toEqual([casey.email, jordan.email]);
      expect(own[0].body).toContain('Alex Rivera confirmed it, too.');
    });
  });

  describe('two people at the same moment', () => {
    const organizations: string[] = [];
    afterAll(async () => {
      await prisma.organization.deleteMany({ where: { id: { in: organizations } } });
    });
    const together = async () => {
      const h = await stayLandlord(prisma, now);
      organizations.push(h.organizationId);
      return { h, r: await filled(h, prisma) };
    };

    it('never put a signature under what was added meanwhile', async () => {
      const { h, r } = await together();
      await expect(
        whileOpen(
          prisma,
          (tx) => addNote(h.alex, r.kitchen, 'A stain', { client: inside(tx), now }),
          () => r.sign(['Alex Rivera']),
        ),
      ).rejects.toThrow(CHANGED);
      expect(await r.state()).toMatchObject(NOBODY);
    });

    it('never lose a tenant’s own word', async () => {
      const { h, r } = await together();
      const seen = await h.version(r.report);
      await expect(
        whileOpen(
          prisma,
          (tx) => confirmReport(h.alex, r.report, seen, { client: inside(tx), now }),
          () => r.sign(['Ben Osei']),
        ),
      ).rejects.toThrow('Alex Rivera has confirmed it already.');
      expect(await r.state()).toMatchObject({ tenantBy: 'Alex Rivera', paperOn: null });
    });

    it('leave every room in a place of its own', async () => {
      const { h, r } = await together();
      const [entry, last] = [
        await h.room(r.report, 'Entry'),
        await h.room(r.report, 'Keys and meters'),
      ];
      await Promise.all([
        moveRoom(h.jordan, entry, 'down', r.options),
        moveRoom(h.alex, last, 'up', r.options),
        moveRoom(h.jordan, r.kitchen, 'up', r.options),
      ]);
      const rooms = await h.rooms(r.report);
      expect(rooms.map(({ position }) => position)).toEqual([0, 1, 2, 3, 4, 5]);
      expect(rooms.at(-2)!.id).toBe(last);
    });
  });
});
