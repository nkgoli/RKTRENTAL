import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import sharp from 'sharp';
import { afterAll, describe, expect, it, vi } from 'vitest';
import type { Person } from '@/lib/auth/person';
import { connect } from '@/lib/db/connect';
import { loadPeople, loadThread, loadWaiting, unreadCount } from '@/lib/messages/load';
import { householdsIn, keepUnread, markSeen, mayWrite, sendMessage } from '@/lib/messages/store';
import { messageLandlord, type MessageLandlord } from './message-landlord';
import { rolledBack } from './rolled-back';
import { phonePhoto } from './stay-landlord';

const now = new Date('2026-12-28T17:00:00Z');
const PDF = new TextEncoder().encode('%PDF-1.4\n%%EOF\n');
const GONE = 'This is gone. Reload the page.';

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('messages', () => {
  const prisma = connect();
  afterAll(() => prisma.$disconnect());
  const check = (
    title: string,
    run: (landlord: MessageLandlord, client: PrismaClient) => Promise<void>,
  ) =>
    it(title, () =>
      rolledBack(prisma, async (client) => run(await messageLandlord(client, now), client)),
    );

  check('stay together for the same people, whoever begins', async (o, client) => {
    const { jordan, alex, dana, kim } = o;
    const first = await o.write(alex, [alex], 'The heating is off.');
    const second = await o.write(
      jordan,
      [alex],
      '  Somebody comes today.\r\nBetween 2 and 4.  ',
      5,
    );
    expect(second.places).toEqual(first.places);
    await o.write(jordan, [kim, dana], 'Welcome!', 6);
    await o.write(jordan, [dana], 'Only for you.', 7);

    expect(await o.texts(jordan, alex)).toEqual([
      'The heating is off.',
      'Somebody comes today.\nBetween 2 and 4.',
    ]);
    expect(await o.texts(jordan, dana, kim)).toEqual(['Welcome!']);
    expect(await o.texts(kim, dana, kim)).toEqual(['Welcome!']);
    expect(await o.texts(dana, dana)).toEqual(['Only for you.']);
    expect(await client.conversation.count({ where: { organizationId: o.organizationId } })).toBe(
      3,
    );

    const thread = (await o.thread(alex, alex))!;
    expect(thread.messages).toMatchObject([
      { number: 1, side: 'TENANT', by: 'Alex Rivera', mine: true, at: now.toISOString() },
      { number: 2, side: 'LANDLORD', by: 'Jordan Mills', mine: false, key: null },
    ]);
    expect(thread.messages[0].key).toEqual(expect.any(String));
  });

  check('are between those who live together, and the landlord', async (o, client) => {
    const { jordan, alex, dana, kim, organizationId } = o;
    const may = (who: Person, ...people: Person[]) => mayWrite(who, o.members(...people), client);
    expect(await may(jordan, alex)).toBe(true);
    expect(await may(jordan, dana, kim)).toBe(true);
    // They never rented a home together.
    expect(await may(jordan, alex, dana)).toBe(false);
    expect(await may(jordan)).toBe(false);
    expect(await may(dana, dana)).toBe(true);
    expect(await may(dana, dana, kim)).toBe(true);
    expect(await may(dana, kim)).toBe(false);
    expect(await may(alex, alex, dana)).toBe(false);
    // Two of three on a lease are left out of what is said to all of them.
    const lee = await o.resident('Lee Fox');
    const { id: leaseId } = await o.lives([dana, kim, lee], '2025-10-01', {
      endDate: new Date('2026-09-30'),
    });
    expect(await may(jordan, dana, lee)).toBe(false);
    expect(await may(jordan, dana, kim, lee)).toBe(true);
    await client.lease.update({ where: { id: leaseId }, data: { status: 'ENDED' } });
    expect(await may(lee, dana, kim, lee)).toBe(true);

    // Before a lease is theirs, only the landlord knows who is going to be on it.
    const sam = await o.resident('Sam Castillo');
    await o.lives([alex, sam], '2027-02-01', { status: 'DRAFT' });
    expect(await may(jordan, alex, sam)).toBe(true);
    expect(await may(alex, alex, sam)).toBe(false);

    await expect(o.write(alex, [dana], 'Hello')).rejects.toThrow(GONE);
    await expect(o.write(jordan, [{ id: 'nobody' }], 'Hello')).rejects.toThrow(GONE);
    expect(await client.message.count({ where: { organizationId } })).toBe(0);
    expect(await o.thread(jordan, alex, dana)).toBeNull();
  });

  check('of one landlord are nothing to another', async (o, client) => {
    const other = await messageLandlord(client, now);
    await o.write(o.alex, [o.alex], 'The heating is off.');
    await expect(o.write(o.jordan, [other.alex], 'Hello')).rejects.toThrow(GONE);
    expect(await loadThread(other.jordan, o.alex.id, { client, now })).toBeNull();
    expect((await other.inbox(other.jordan)).rows).toEqual([]);
    expect(await unreadCount(other.jordan, client)).toBe(0);
    await markSeen(other.jordan, o.alex.id, 1, client);
    await keepUnread(other.jordan, o.alex.id, client);
    expect(await client.conversationReader.count({ where: { userId: other.jordan.id } })).toBe(0);
    expect(await householdsIn(other.organizationId, o.propertyId, { client, now })).toBeNull();
    await expect(other.write(other.jordan, { building: o.propertyId }, 'Hello')).rejects.toThrow(
      GONE,
    );
  });

  check('stay with whoever left, and nobody joins them later', async (o, client) => {
    const { jordan, dana, kim, shared } = o;
    await o.write(kim, [dana, kim], 'Our sink is leaking.');
    // Kim moves out, and Lee moves in with Dana.
    await client.lease.update({
      where: { id: shared.id },
      data: { status: 'TERMINATED', moveOutDate: new Date('2026-12-20') },
    });
    const lee = await o.resident('Lee Fox');
    await o.lives([dana, lee], '2026-12-21', { unitId: shared.unitId });

    expect(await o.texts(kim, dana, kim)).toEqual(['Our sink is leaking.']);
    await o.write(kim, [dana, kim], 'Is it fixed?', 1);
    expect((await o.inbox(lee)).rows.map(({ members }) => members)).toEqual([
      o.members(dana, lee),
      lee.id,
    ]);
    expect(await o.thread(lee, dana, kim)).toBeNull();
    // Dana finds both.
    expect((await o.inbox(dana)).rows).toMatchObject([
      { members: o.members(dana, kim), names: ['Kim Lee'], unread: true, text: 'Is it fixed?' },
      { members: o.members(dana, lee), names: ['Lee Fox'], unread: false, at: null },
      { members: dana.id, names: [], at: null },
    ]);
    expect((await o.thread(jordan, dana, kim))!.home).toMatchObject({ left: true });
    expect((await o.thread(jordan, dana, lee))!.home).toMatchObject({ left: false });
  });

  check('wait for the landlord until one of the team has answered', async (o, client) => {
    const { jordan, alex, dana, kim } = o;
    const casey = await o.manager('Casey Ford');
    const waiting = async (who: Person) => {
      const { rows } = await o.inbox(who);
      // Opened beside the list, a conversation says the same.
      for (const { members, unread } of rows)
        expect((await o.inbox(who, { members })).thread!.unread).toBe(unread);
      return [
        rows.filter(({ unread }) => unread).map(({ members }) => members),
        await unreadCount(who, client),
      ];
    };
    await o.write(alex, [alex], 'The heating is off.');
    await o.write(dana, [dana, kim], 'The sink leaks.', 1);
    const [a, b] = [alex.id, o.members(dana, kim)];
    expect(await waiting(jordan)).toEqual([[b, a], 2]);

    // Who has read one still leaves it to the others.
    await markSeen(jordan, a, 1, client);
    expect(await waiting(jordan)).toEqual([[b], 1]);
    expect(await waiting(casey)).toEqual([[b, a], 2]);
    await o.write(casey, [dana, kim], 'The plumber is on the way.', 2);
    expect(await waiting(jordan)).toEqual([[], 0]);
    expect(await waiting(casey)).toEqual([[a], 1]);
    // Two on one side are still two people.
    for (const [who, mine] of [
      [casey, true],
      [jordan, false],
    ] as const)
      expect((await o.thread(who, dana, kim))!.messages.at(-1)).toMatchObject({
        by: 'Casey Ford',
        mine,
        key: mine ? expect.any(String) : null,
      });

    // What goes to the whole building answers nobody.
    await o.write(casey, { building: o.propertyId }, 'The water is off on Friday.', 3);
    expect(await waiting(casey)).toEqual([[a], 1]);
    // The next one waits for both again.
    await o.write(kim, [dana, kim], 'Thank you!', 4);
    expect(await waiting(jordan)).toEqual([[b], 1]);
    expect(await waiting(casey)).toEqual([[b, a], 2]);
  });

  check('can be kept as unread by one of the team, until they come back', async (o, client) => {
    const { jordan, alex } = o;
    const casey = await o.manager('Casey Ford');
    await o.write(alex, [alex], 'Can I paint the kitchen?');
    await markSeen(jordan, alex.id, 1, client);
    expect(await unreadCount(jordan, client)).toBe(0);
    await keepUnread(jordan, alex.id, client);
    expect((await o.thread(jordan, alex))!.unread).toBe(true);
    expect(await unreadCount(jordan, client)).toBe(1);
    await o.write(casey, [alex], 'Yes, in white.', 1);
    // Jordan still wants to come back to it.
    expect(await unreadCount(jordan, client)).toBe(1);
    expect(await unreadCount(casey, client)).toBe(0);
    await markSeen(jordan, alex.id, 2, client);
    expect(await unreadCount(jordan, client)).toBe(0);

    // One that Jordan never opened.
    await keepUnread(casey, alex.id, client);
    expect(await unreadCount(casey, client)).toBe(1);
    // Where nobody has asked anything, there is nothing to come back to.
    await o.write(jordan, [o.dana], 'Welcome!', 2);
    await keepUnread(jordan, o.dana.id, client);
    expect(await unreadCount(jordan, client)).toBe(0);
    // It is nothing for a tenant to keep.
    await markSeen(alex, alex.id, 2, client);
    await keepUnread(alex, alex.id, client);
    expect(await unreadCount(alex, client)).toBe(0);
  });

  check('wait for each tenant who has not looked at them', async (o, client) => {
    const { jordan, dana, kim } = o;
    const both = o.members(dana, kim);
    await o.write(jordan, [dana, kim], 'Welcome!');
    await o.write(dana, [dana, kim], 'Thank you!', 1);
    expect(await unreadCount(dana, client)).toBe(0);
    expect(await unreadCount(kim, client)).toBe(1);
    // Kim read the first one, and Dana's came in while they were looking.
    await markSeen(kim, both, 1, client);
    expect(await unreadCount(kim, client)).toBe(1);
    await markSeen(kim, both, 2, client);
    expect(await unreadCount(kim, client)).toBe(0);
    // It never goes back, nor beyond what there is.
    await markSeen(kim, both, 1, client);
    expect(await unreadCount(kim, client)).toBe(0);
    await markSeen(kim, both, 99, client);
    for (const number of [0, -1, 1.5, Number.NaN, 2 ** 31])
      await markSeen(kim, both, number, client);
    await o.write(jordan, [dana, kim], 'See you on Monday.', 2);
    expect(await unreadCount(kim, client)).toBe(1);

    // The landlord sees who has, and tenants don't hear about each other.
    const seen = (await o.thread(jordan, dana, kim))!.people;
    expect(Object.fromEntries(seen.map(({ name, seen }) => [name, seen]))).toEqual({
      'Dana Das': 2,
      'Kim Lee': 2,
    });
    expect(await o.thread(dana, dana, kim)).toMatchObject({
      names: ['Kim Lee'],
      home: null,
      people: [],
    });
  });

  check('to a building reach every home that somebody lives in', async (o, client) => {
    const { jordan, alex, dana, kim, own } = o;
    const lee = await o.resident('Lee Fox');
    const sam = await o.resident('Sam Castillo');
    await o.lives([lee], '2027-01-15');
    // Sam has left, and Alex rents a parking place as well.
    const left = await o.lives([sam], '2026-01-01');
    await client.lease.update({
      where: { id: left.id },
      data: { status: 'TERMINATED', moveOutDate: new Date('2026-06-30') },
    });
    await o.lives([alex], '2026-11-01');
    await o.write(alex, [alex], 'Hello', -10);
    const building = { building: o.propertyId };
    const households = [alex.id, o.members(dana, kim)].sort();
    expect(await householdsIn(o.organizationId, o.propertyId, { client, now })).toEqual({
      name: 'Maple Court',
      members: households,
    });
    const { id, places } = await o.write(jordan, building, 'The water is off on Friday.');
    expect(places.map(({ members }) => members).sort()).toEqual(households);
    for (const who of [[alex], [dana, kim]])
      expect((await o.thread(who[0], ...who))!.messages.at(-1)).toMatchObject({
        text: 'The water is off on Friday.',
        everyoneAt: 'Maple Court',
        number: who.length === 1 ? 2 : 1,
      });
    expect(await unreadCount(kim, client)).toBe(1);

    // The landlord finds it once, and each conversation where it was.
    const list = await o.inbox(jordan);
    expect(list.notices).toMatchObject([{ id, building: 'Maple Court', homes: 2, by: 'You' }]);
    expect(list.rows).toMatchObject([{ members: alex.id, text: 'Hello', unread: true }]);
    await markSeen(kim, o.members(dana, kim), 1, client);
    const { everyone } = await o.inbox(jordan, { sent: id });
    expect(everyone!.said).toMatchObject({ id, by: 'Jordan Mills', mine: true });
    expect(everyone!.homes).toEqual([
      {
        ...{ members: alex.id, names: ['Alex Rivera'], home: 'Maple Court 101, Maple Court 105' },
        // Two homes have no number together.
        ...{ no: '', seen: false, reached: true },
      },
      {
        ...{ members: o.members(dana, kim), names: ['Dana Das', 'Kim Lee'] },
        ...{ home: 'Maple Court 102', no: '102', seen: true, reached: true },
      },
    ]);
    expect((await o.inbox(jordan, { members: alex.id })).thread!.home).toEqual({
      unitId: own.unitId,
      name: 'Maple Court 101, Maple Court 105',
      no: '',
      left: false,
    });

    // An answer comes from one home alone.
    await o.write(dana, [dana, kim], 'All day?', 1);
    expect((await o.inbox(jordan)).rows.map(({ members }) => members)).toEqual([
      o.members(dana, kim),
      alex.id,
    ]);
    expect(await o.texts(alex, alex)).toEqual(['Hello', 'The water is off on Friday.']);

    // Tenants write to their landlord and to nobody else.
    await expect(o.write(alex, building, 'Party!')).rejects.toThrow(GONE);
    const empty = await client.property.create({
      data: {
        organizationId: o.organizationId,
        ownerId: jordan.id,
        name: 'Elm House',
        type: 'SINGLE_UNIT',
        ...{ street: '2 Elm St', city: 'Austin', state: 'TX', postalCode: '78701' },
      },
    });
    await expect(o.write(jordan, { building: empty.id }, 'Hello')).rejects.toThrow(
      'Nobody lives there right now.',
    );
    expect((await o.inbox(alex, { sent: id })).everyone).toBeNull();
  });

  check('come once, however often they are sent', async (o, client) => {
    const { jordan, alex, storage } = o;
    const key = randomUUID();
    const files = [{ name: 'Plan.pdf', type: 'application/pdf', body: PDF }];
    const first = await o.write(alex, [alex], 'Here it is.', 0, { key, files });
    const kept = storage.keys();
    expect(kept).toHaveLength(1);
    const again = await o.write(alex, [alex], 'Here it is.', 1, { key, files });
    expect(again).toEqual(first);
    expect(storage.keys()).toEqual(kept);
    expect(await o.texts(jordan, alex)).toEqual(['Here it is.']);
    // Nobody finds out about it with a key of theirs.
    await expect(o.write(jordan, [alex], 'Hello', 2, { key })).rejects.toThrow(GONE);
    await expect(o.write(jordan, [alex], 'Hello', 2, { key: 'short' })).rejects.toThrow(GONE);
    expect(await client.document.count({ where: { organizationId: o.organizationId } })).toBe(1);
  });

  check('carry photos and papers, which only those in it can open', async (o, client) => {
    const { jordan, alex, storage } = o;
    const photo = { name: 'IMG 1.JPG', type: 'image/jpeg', body: await phonePhoto(3000, 2000) };
    const paper = { name: 'House rules.pdf', type: 'application/pdf', body: PDF };
    await o.write(jordan, [alex], '', 0, { files: [paper, photo] });
    const [message] = (await o.thread(alex, alex))!.messages;
    expect(message).toMatchObject({
      text: '',
      files: [
        { name: 'House rules.pdf', photo: false, sizeBytes: PDF.byteLength },
        { name: 'IMG 1.jpg', photo: true },
      ],
    });
    expect((await o.inbox(alex)).rows[0].text).toBe('2 files');
    const documents = await client.document.findMany({
      where: { messageId: message.id },
      orderBy: { sortOrder: 'asc' },
    });
    // Upright, small enough, and without where it was taken.
    const kept = (await storage.get(documents[1].storageKey))!.body;
    expect(await sharp(kept).metadata()).toMatchObject({
      width: 1333,
      height: 2000,
      format: 'jpeg',
    });
    expect((await sharp(kept).metadata()).exif).toBeUndefined();
    expect(documents.every(({ storageKey }) => storageKey.includes('/message/'))).toBe(true);
    expect((await storage.get(documents[0].storageKey))!.body).toEqual(PDF);
  });

  check(
    'are refused before anything is kept when something is wrong with them',
    async (o, client) => {
      const { alex, storage } = o;
      const file = (name: string, body: Uint8Array = PDF, type = '') => ({ name, type, body });
      const refused = (text: string, files: ReturnType<typeof file>[] = []) =>
        o.write(alex, [alex], text, 0, { files }).then(
          () => 'sent',
          (error: Error) => error.message,
        );
      expect(await refused('  \n ')).toBe('Write something first.');
      expect(await refused('a'.repeat(5001))).toBe('A message can have up to 5,000 characters.');
      expect(await refused('', Array(6).fill(file('a.pdf')))).toBe(
        'A message can have up to 5 files.',
      );
      expect(await refused('', [file('a.exe')])).toBe(
        '“a.exe” can’t be sent. Choose a photo, a PDF or a Word file.',
      );
      expect(await refused('', [file('fake.pdf', new TextEncoder().encode('<html>'))])).toBe(
        '“fake.pdf” can’t be sent. Choose a photo, a PDF or a Word file.',
      );
      const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
      expect(await refused('', [file('torn.jpg', jpeg)])).toBe(
        '“torn.jpg” can’t be read. Choose another photo.',
      );
      const large = new Uint8Array(26 * 1024 * 1024);
      large.set(PDF);
      expect(await refused('', [file('large.pdf', large)])).toBe('A file can have up to 25 MB.');
      const half = large.subarray(0, 20 * 1024 * 1024);
      expect(await refused('', Array(3).fill(file('half.pdf', half)))).toBe(
        'Together, the files can have up to 50 MB.',
      );
      expect(storage.keys()).toEqual([]);
      expect(await client.message.count({ where: { organizationId: o.organizationId } })).toBe(0);
    },
  );

  check('leave nothing behind when they could not be sent', async (o, client) => {
    const { alex, storage } = o;
    const files = [
      { name: 'a.pdf', type: '', body: PDF },
      { name: 'b.pdf', type: '', body: PDF },
    ];
    const send = (put: typeof storage.put) =>
      sendMessage(
        alex,
        { to: { members: alex.id }, text: '', files, key: randomUUID() },
        { client, now, storage: { ...storage, put } },
      );
    let count = 0;
    const second = vi.fn(async (key: string, body: Uint8Array) => {
      if (++count === 2) throw new Error('The disk is full');
      return storage.put(key, body);
    });
    await expect(send(second)).rejects.toThrow('The disk is full');
    expect(storage.keys()).toEqual([]);
    expect(await client.message.count({ where: { organizationId: o.organizationId } })).toBe(0);
  });

  check('stop when somebody sends too many', async (o, client) => {
    const { jordan, alex, organizationId } = o;
    await client.message.createMany({
      data: Array.from({ length: 100 }, (_, index) => ({
        organizationId,
        side: 'TENANT' as const,
        by: alex.name,
        byId: alex.id,
        text: `${index}`,
        sendKey: randomUUID(),
        createdAt: o.after(-30),
      })),
    });
    await expect(o.write(alex, [alex], 'One more')).rejects.toThrow(
      'That’s a lot of messages. Try again in an hour.',
    );
    await o.write(jordan, [alex], 'Please call me.');
    await o.write(alex, [alex], 'One more', 31);
    expect(await o.texts(jordan, alex)).toEqual(['Please call me.', 'One more']);
  });

  check('are listed newest first, a page at a time', async (o) => {
    const { jordan, alex, dana, kim } = o;
    for (const [index, who] of [[alex], [dana, kim], [dana], [kim]].entries())
      await o.write(jordan, who, `No. ${index}`, index);
    await o.write(jordan, { building: o.propertyId }, 'To all', 2.5);
    const seen = async (rows?: number) => {
      const list = await o.inbox(jordan, {}, rows);
      return [list.rows.map(({ text }) => text), list.notices.map(({ text }) => text), list.more];
    };
    expect(await seen()).toEqual([['No. 3', 'No. 2', 'No. 1', 'No. 0'], ['To all'], false]);
    expect(await seen(2)).toEqual([['No. 3'], ['To all'], true]);
    expect(await seen(3)).toEqual([['No. 3', 'No. 2'], ['To all'], true]);
    expect(await seen(5)).toEqual([['No. 3', 'No. 2', 'No. 1', 'No. 0'], ['To all'], false]);

    const [row] = (await o.inbox(jordan)).rows.slice(2);
    expect(row).toMatchObject({ home: 'Maple Court 102', by: 'You', unread: false });
    expect(row.names.sort()).toEqual(['Dana Das', 'Kim Lee']);
  });

  check('say who wrote last where that is not clear', async (o) => {
    const { jordan, alex, dana, kim } = o;
    const casey = await o.manager('Casey Ford');
    await o.write(alex, [alex], 'Hello');
    await o.write(kim, [dana, kim], 'Hello', 1);
    const by = async (who: Person) =>
      Object.fromEntries((await o.inbox(who)).rows.map(({ members, by }) => [members, by]));
    const both = o.members(dana, kim);
    expect(await by(jordan)).toEqual({ [alex.id]: null, [both]: 'Kim' });
    expect(await by(dana)).toEqual({ [both]: 'Kim', [dana.id]: null });
    expect(await by(kim)).toEqual({ [both]: 'You', [kim.id]: null });
    await o.write(casey, [alex], 'Hi', 2);
    expect(await by(jordan)).toMatchObject({ [alex.id]: 'Casey' });
    expect(await by(casey)).toMatchObject({ [alex.id]: 'You' });
    expect(await by(alex)).toEqual({ [alex.id]: 'Casey' });
  });

  check('can be read back to the first one', async (o, client) => {
    const { jordan, alex, organizationId } = o;
    await o.write(alex, [alex], 'No. 1');
    const { id: conversationId } = await client.conversation.findFirstOrThrow({
      where: { organizationId },
    });
    for (let number = 2; number <= 120; number++) {
      const { id: messageId } = await client.message.create({
        data: {
          ...{ organizationId, side: 'TENANT', by: alex.name, byId: alex.id },
          ...{ text: `No. ${number}`, sendKey: randomUUID(), createdAt: o.after(number) },
        },
      });
      await client.conversationMessage.create({
        data: { organizationId, conversationId, number, messageId },
      });
    }
    await client.conversation.update({
      where: { id: conversationId },
      data: { count: 120, asked: 120 },
    });
    const numbers = async (before?: number) =>
      (await loadThread(jordan, alex.id, { client, now, before }))!.messages.map(
        ({ number }) => number,
      );
    const newest = await numbers();
    expect([newest[0], newest.at(-1), newest.length]).toEqual([71, 120, 50]);
    const older = await numbers(71);
    expect([older[0], older.at(-1), older.length]).toEqual([21, 70, 50]);
    expect(await numbers(21)).toHaveLength(20);
    expect(await numbers(1)).toEqual([]);
  });

  check('say how each tenant is reached', async (o, client) => {
    const { jordan, organizationId } = o;
    const person = async (name: string, email: string | null) => ({
      ...(await client.tenant.create({
        data: { organizationId, name, email, phone: '512-555-0100' },
      })),
      side: 'TENANT' as const,
    });
    const lee = await person('Lee Fox', 'lee@example.test');
    const sam = await person('Sam Castillo', null);
    const invited = await o.resident('Mo Park', { passwordHash: null });
    const silent = await o.resident('Priya Shah', { emailNotificationsEnabled: false });
    const reach = async (who: Pick<Person, 'id'>, mails = true) => {
      const thread = await loadThread(jordan, who.id, { client, now, mails: async () => mails });
      return thread!.people[0].reach;
    };
    expect(await reach(o.alex)).toBe('app');
    expect(await reach(silent)).toBe('app');
    expect(await reach(lee)).toBe('email');
    expect(await reach(invited)).toBe('email');
    expect(await reach(sam)).toBe('none');
    // Nothing leaves without a mail server.
    expect(await reach(lee, false)).toBe('none');
    expect(await reach(o.alex, false)).toBe('app');
    expect((await o.thread(jordan, sam))!.people).toMatchObject([
      { name: 'Sam Castillo', phone: '512-555-0100', seen: 0, mail: null },
    ]);
  });

  check('can begin with everybody who rents or rented', async (o, client) => {
    const { organizationId, alex, dana, kim } = o;
    const lee = await o.resident('Lee Fox');
    const sam = await o.resident('Sam Castillo');
    const mo = await o.resident('Mo Park');
    await o.lives([lee], '2027-01-15');
    const left = await o.lives([sam], '2026-01-01');
    await client.lease.update({
      where: { id: left.id },
      data: { status: 'TERMINATED', moveOutDate: new Date('2026-06-30') },
    });
    const { buildings, others } = await loadPeople(organizationId, { client, now });
    expect(buildings).toHaveLength(1);
    expect(buildings[0]).toMatchObject({ id: o.propertyId, name: 'Maple Court' });
    expect(
      buildings[0].homes.map(({ home, no, people, living }) => [
        ...[home, no, living],
        people.map(({ name }) => name).sort(),
      ]),
    ).toEqual([
      ['Maple Court 101', '101', true, ['Alex Rivera']],
      ['Maple Court 102', '102', true, ['Dana Das', 'Kim Lee']],
      // They move in next month.
      ['Maple Court 103', '103', false, ['Lee Fox']],
    ]);
    expect(buildings[0].homes[1].members).toBe(o.members(dana, kim));
    expect(others).toEqual([
      {
        ...{ members: mo.id, people: [{ id: mo.id, name: 'Mo Park' }] },
        ...{ home: null, no: '', living: false, left: false },
      },
      {
        ...{ members: sam.id, people: [{ id: sam.id, name: 'Sam Castillo' }] },
        ...{ home: 'Maple Court 104', no: '104', living: false, left: true },
      },
    ]);
    expect(alex.id).toBeTruthy();
  });

  check('wait under Today with what the tenant wrote', async (o, client) => {
    const { jordan, alex, dana, kim } = o;
    await o.write(alex, [alex], 'The heating\nis off.');
    await o.write(dana, [dana, kim], '', 1, {
      files: [
        {
          name: 'leak.png',
          type: 'image/png',
          body: await sharp(await phonePhoto())
            .png()
            .toBuffer(),
        },
      ],
    });
    const waiting = () => loadWaiting(jordan, { client, now });
    expect(await waiting()).toMatchObject([
      { by: 'Dana Das', text: 'Photo', home: { name: 'Maple Court 102', left: false } },
      { by: 'Alex Rivera', text: 'The heating is off.', at: now.toISOString() },
    ]);
    await o.write(jordan, [alex], 'I’ll look at it.', 2);
    expect((await waiting()).map(({ by }) => by)).toEqual(['Dana Das']);
    // Kept for later: what they asked is what it is about.
    await keepUnread(jordan, alex.id, client);
    expect((await waiting()).map(({ by, text }) => [by, text])).toEqual([
      ['Alex Rivera', 'The heating is off.'],
      ['Dana Das', 'Photo'],
    ]);
  });

  describe('at the same moment', () => {
    const organizations: string[] = [];
    afterAll(async () => {
      await prisma.organization.deleteMany({ where: { id: { in: organizations } } });
    });

    it('keep their places, come once, and none waits for another forever', async () => {
      const o = await messageLandlord(prisma, now);
      organizations.push(o.organizationId);
      const { jordan, alex, dana, kim } = o;
      const building = { building: o.propertyId };
      const files = [{ name: 'Plan.pdf', type: 'application/pdf', body: PDF }];
      const key = randomUUID();
      const twice = () => o.write(alex, [alex], 'Pressed twice', 0, { key, files });
      // Nobody has written before: all of them would begin the conversations.
      const [one, other] = await Promise.all([
        twice(),
        twice(),
        ...['a', 'b', 'c'].map((text) => o.write(jordan, [alex], text)),
        ...['d', 'e'].map((text) => o.write(jordan, building, text)),
        ...['f', 'g'].map((text) => o.write(dana, [dana, kim], text)),
        o.write(kim, [dana, kim], 'h'),
      ]);
      expect(one).toEqual(other);
      expect(o.storage.keys()).toHaveLength(1);

      const talk = (await o.thread(jordan, alex))!;
      expect(talk.messages.map(({ number }) => number)).toEqual([1, 2, 3, 4, 5, 6]);
      expect(talk.messages.map(({ text }) => text).sort()).toEqual([
        ...['Pressed twice', 'a', 'b', 'c', 'd', 'e'],
      ]);
      const shared = (await o.thread(jordan, dana, kim))!;
      expect(shared.messages.map(({ number }) => number)).toEqual([1, 2, 3, 4, 5]);
      expect(shared.messages.map(({ text }) => text).sort()).toEqual(['d', 'e', 'f', 'g', 'h']);
      const kept = await prisma.conversation.findMany({
        where: { organizationId: o.organizationId },
        orderBy: { count: 'asc' },
        select: { count: true, _count: { select: { messages: true, tenants: true } } },
      });
      expect(kept).toEqual([
        { count: 5, _count: { messages: 5, tenants: 2 } },
        { count: 6, _count: { messages: 6, tenants: 1 } },
      ]);
    });
  });
});
