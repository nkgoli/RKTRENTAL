import type { PrismaClient } from '@prisma/client';
import sharp from 'sharp';
import { afterAll, describe, expect, it } from 'vitest';
import { connect } from '@/lib/db/connect';
import { loadHomes } from '@/lib/homes/load';
import { allHomes } from '@/lib/homes/look';
import { loadLeasing } from '@/lib/leasing/load';
import { rowOf } from '@/lib/leasing/steps';
import { ListingError } from '@/lib/listings/core';
import { openHome, openHomes } from '@/lib/listings/offered';
import { photoKey } from '@/lib/listings/photos';
import { askQuestion, markAnswered, questionsOn, removeQuestion } from '@/lib/listings/questions';
import { closeListing, listingDraft, saveListing } from '@/lib/listings/store';
import { manager } from '../support/team';
import { d } from './landlord';
import { listingLandlord, type ListingLandlord } from './listing-landlord';
import { rolledBack } from './rolled-back';

/** The day most homes here are offered on. */
const now = new Date('2026-12-24T15:00:00.000Z');
const later = (days: number) => new Date(now.getTime() + days * 86_400_000);

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('listings (PostgreSQL)', () => {
  const prisma = connect();
  afterAll(() => prisma.$disconnect());

  const test = (run: (at: ListingLandlord & { client: PrismaClient }) => Promise<void>) =>
    rolledBack(prisma, async (client) => run({ client, ...(await listingLandlord(client, now)) }));
  /** The two parts of the address of a page. */
  const partsOf = (href: string) => href.split('/').slice(2) as [string, string];
  const refused = async (work: Promise<unknown>) => {
    const error = await work.then(
      () => null,
      (reason: unknown) => reason,
    );
    if (!(error instanceof ListingError)) throw error ?? new Error('It was not refused.');
    return [error.field, error.message];
  };

  it('opens a page that says what somebody typed', () =>
    test(async ({ client, organizationId, unitId, property, photo, list, storage, jordan }) => {
      await client.unit.update({
        where: { id: unitId },
        data: { amenities: ['Dishwasher', 'Shared laundry'], hasBalconyPatio: true, number: '3A' },
      });
      await client.property.update({
        where: { id: property.id },
        data: { hasSharedLaundry: true },
      });
      const door = await photo('Door.jpg');
      const front = await photo('Front.jpg', { propertyId: property.id });
      const { href } = await list({
        ...{ moveInFeeCents: 15_050, freeOn: d('2027-01-01'), pets: 'CATS', text: 'Two rooms.' },
        ...{ phone: '(512) 555-0100', photos: [front, door] },
      });
      expect(href).toMatch(/^\/rent\/harbor-homes(-\d+)?\/2-bed-apartment-in-austin-[a-z2-9]{4}$/);
      const [landlord, home] = partsOf(href);
      const found = (await openHome(landlord, home, client))!;
      const photos = await client.listingPhoto.findMany({ orderBy: { position: 'asc' } });
      expect(found.landlord).toEqual({ name: 'Harbor Homes', slug: landlord, logo: null });
      expect(found.home).toEqual({
        slug: home,
        title: '1 Maple St, Unit 3A',
        place: 'Austin, TX 78701',
        kind: '2-bed apartment in Austin',
        size: '2 beds · 1 bath · 900 sq ft',
        rentCents: 185_000,
        depositCents: 185_000,
        moveInFeeCents: 15_050,
        freeOn: '2027-01-01',
        pets: 'CATS',
        features: ['Dishwasher', 'Shared laundry', 'Balcony or patio'],
        text: 'Two rooms.',
        phone: '(512) 555-0100',
        photos: photos
          .filter((row) => row.organizationId === organizationId)
          .map(({ id }) => ({ id, width: 800, height: 500 })),
      });
      expect((await openHomes(landlord, client))!.homes).toEqual([found.home]);
      // The rent is the home's own.
      const { listedRent } = await client.unit.findUniqueOrThrow({ where: { id: unitId } });
      expect(Number(listedRent)).toBe(1850);
      expect(await client.listing.findFirst({ where: { unitId } })).toMatchObject({
        openSince: now,
        openedById: jordan.id,
      });
      // Copies in two sizes, and nothing of the files themselves.
      const widths = await Promise.all(
        (['large', 'small'] as const).map(async (size) => {
          const file = storage.files.get(photoKey(organizationId, found.home!.photos[0].id, size))!;
          return (await sharp(file).metadata()).width;
        }),
      );
      expect(widths).toEqual([800, 640]);
      expect(storage.keys().filter((key) => key.includes('/listing/'))).toHaveLength(4);
    }));

  it('can leave out the address', () =>
    test(async ({ client, list }) => {
      const [landlord, home] = partsOf((await list({ showsAddress: false })).href);
      const found = (await openHome(landlord, home, client))!;
      expect(found.home).toMatchObject({ title: '2-bed apartment in Austin', place: null });
      expect(JSON.stringify(found.home)).not.toMatch(/Maple|78701|101/);
    }));

  it('keeps its address and its day when it is changed', () =>
    test(async ({ client, unitId, photo, list, storage, casey, jordan }) => {
      const [door, hall, bath] = [
        await photo('Door.jpg'),
        await photo('Hall.jpg'),
        await photo('Bath.jpg'),
      ];
      const { href } = await list({ photos: [door, hall] });
      const idsOf = async () => {
        const where = { listing: { unitId } };
        const rows = await client.listingPhoto.findMany({ where, orderBy: { position: 'asc' } });
        return new Map(rows.map(({ documentId, id }) => [documentId, id]));
      };
      const before = await idsOf();
      const changed = await list(
        { photos: [bath, door], text: 'New.', depositCents: null, rentCents: 200_000 },
        { by: casey.id, at: later(3) },
      );
      expect(changed.href).toBe(href);
      expect(await client.listing.findFirst({ where: { unitId } })).toMatchObject({
        ...{ openSince: now, openedById: jordan.id, text: 'New.', deposit: null },
      });
      const after = await idsOf();
      expect([...after.keys()]).toEqual([bath, door]);
      // The one that stayed is the same copy, and the one that went is deleted.
      expect(after.get(door)).toBe(before.get(door));
      const copies = storage.keys().filter((key) => key.includes('/listing/'));
      expect(copies).toHaveLength(4);
      expect(copies.some((key) => key.includes(before.get(hall)!))).toBe(false);
    }));

  it('is gone once it is closed, and begins again with what it said', () =>
    test(async ({ client, organizationId, unitId, list, photo, storage, casey }) => {
      const door = await photo('Door.jpg');
      const { href } = await list({ text: 'Two rooms.', pets: 'DOGS', photos: [door] });
      const [landlord, home] = partsOf(href);
      await closeListing('somebody-else', unitId, client);
      expect((await openHome(landlord, home, client))!.home).not.toBeNull();
      await closeListing(organizationId, unitId, client);
      expect(await openHome(landlord, home, client)).toEqual({
        landlord: { name: 'Harbor Homes', slug: landlord, logo: null },
        home: null,
      });
      expect((await openHomes(landlord, client))!.homes).toEqual([]);
      const kept = storage.keys();
      expect(await listingDraft(organizationId, unitId, client)).toMatchObject({
        ...{ text: 'Two rooms.', pets: 'DOGS', chosen: [door], showsAddress: true },
      });
      expect((await list({ photos: [door] }, { by: casey.id, at: later(9) })).href).toBe(href);
      expect(storage.keys()).toEqual(kept);
      expect(await client.listing.findFirst({ where: { unitId } })).toMatchObject({
        ...{ openSince: later(9), openedById: casey.id },
      });
    }));

  it('ends once everybody has signed for the home, however that was done', () =>
    test(async ({ client, property, unitId, vacant, lease, list }) => {
      const stands = async (unit: string, href: string) => {
        const [landlord, home] = partsOf(href);
        const { home: shown } = (await openHome(landlord, home, client))!;
        const listed = (await openHomes(landlord, client))!.homes.some(({ slug }) => slug === home);
        expect(listed, unit).toBe(shown !== null);
        return listed;
      };
      const { href } = await list();
      const old = { startDate: d('2024-01-01'), endDate: d('2024-12-31'), term: 'FIXED' as const };
      await lease({ ...old, unitId, status: 'ENDED', signedAt: d('2023-12-20') });
      expect(await stands(unitId, href)).toBe(true);
      const next = { startDate: d('2027-01-15'), endDate: d('2027-12-31'), term: 'FIXED' as const };
      const { id } = await lease({ ...next, unitId, eSignStatus: 'SENT', createdAt: later(1) });
      expect(await stands(unitId, href)).toBe(true);
      const where = { id };
      await client.lease.update({ where, data: { eSignStatus: 'SIGNED', signedAt: later(2) } });
      expect(await stands(unitId, href)).toBe(false);

      // On paper, before the app knew of it.
      const other = await vacant();
      const second = await list({}, { unit: other });
      await lease({
        ...{ ...next, unitId: other, eSignStatus: 'SIGNED_ELSEWHERE', createdAt: later(1) },
      });
      expect(await stands(other, second.href)).toBe(false);
      // The lease of those who live there until then says nothing about who comes next.
      const third = await vacant();
      const last = await list({}, { unit: third });
      const until = {
        startDate: d('2026-02-01'),
        endDate: d('2027-01-31'),
        term: 'FIXED' as const,
      };
      await lease({
        ...{ ...until, unitId: third, eSignStatus: 'SIGNED_ELSEWHERE', createdAt: later(1) },
      });
      expect(await stands(third, last.href)).toBe(true);
      // Offered again, it is there again.
      await list({}, { unit: other, at: later(5) });
      expect(await stands(other, second.href)).toBe(true);
      await client.property.update({
        where: { id: property.id },
        data: { archivedAt: later(6) },
      });
      expect(await stands(other, second.href)).toBe(false);
    }));

  it('gives the second of two landlords with the same name a number', () =>
    rolledBack(prisma, async (client) => {
      const name = 'Quince & Quill Homes';
      const slugs: string[] = [];
      for (let count = 0; count < 3; count++) {
        const { list, organizationId } = await listingLandlord(client, now, name);
        slugs.push(partsOf((await list()).href)[0]);
        // It stays when the company gets another name.
        await client.organization.update({
          where: { id: organizationId },
          data: { name: 'Other' },
        });
        expect(partsOf((await list()).href)[0]).toBe(slugs.at(-1));
      }
      expect(slugs).toEqual(['quince-quill-homes', 'quince-quill-homes-2', 'quince-quill-homes-3']);
    }));

  it('shows only photos of the home and its building, of a kind every browser knows', () =>
    test(async ({ client, organizationId, unitId, property, vacant, photo, list, storage }) => {
      const other = await listingLandlord(client, now);
      const neighbor = await photo('Next door.jpg', { unitId: await vacant() });
      const theirs = await other.photo('Theirs.jpg');
      const heic = await photo('Phone.heic', { mimeType: 'image/heic' });
      const plan = await photo('Plan.jpg', { kind: 'OTHER' });
      const wrong = ['photos', 'A photo was removed. Choose again.'];
      for (const id of [neighbor, theirs, heic, plan, 'nothing'])
        expect(await refused(list({ photos: [id] })), id).toEqual(wrong);

      const front = await photo('Front.png', { propertyId: property.id, mimeType: 'image/png' });
      const second = await photo('Hall.jpg', { sortOrder: 2 });
      const first = await photo('Door.jpg', { sortOrder: 1 });
      const cover = await photo('Living room.jpg', { isCover: true });
      const draft = (await listingDraft(organizationId, unitId, client))!;
      expect(draft.photos.map(({ id }) => id)).toEqual([cover, first, second, front]);

      // One that can't be read stops all of it, and leaves nothing behind.
      const { storageKey } = await client.document.findUniqueOrThrow({ where: { id: second } });
      storage.files.set(storageKey, new TextEncoder().encode('no picture'));
      const before = storage.keys();
      expect(await refused(list({ photos: [first, second] }))).toEqual([
        ...['photos', '“Hall.jpg” can’t be shown. Choose another photo.'],
      ]);
      expect(storage.keys()).toEqual(before);
      expect(await client.listing.count({ where: { organizationId } })).toBe(0);
    }));

  it('leaves no copies when it can’t be saved', () =>
    test(async ({ client, organizationId, unitId, photo, says, storage, jordan }) => {
      const door = await photo('Door.jpg');
      const before = storage.keys();
      // Somebody deletes the photo while it is copied.
      const slow = {
        ...storage,
        get: async (key: string) => {
          const file = await storage.get(key);
          await client.document.delete({ where: { id: door } });
          return file;
        },
      };
      await expect(
        saveListing({ organizationId, subjectId: jordan.id }, unitId, says({ photos: [door] }), {
          client,
          now,
          storage: slow,
        }),
      ).rejects.toThrow();
      expect(storage.keys()).toEqual(before);
      expect(await client.listing.count({ where: { organizationId } })).toBe(0);
    }));

  it('leaves no copies when one of them can’t be stored', () =>
    test(async ({ client, organizationId, unitId, photo, says, storage, jordan }) => {
      const photos = [await photo('Door.jpg'), await photo('Garden.jpg')];
      const before = storage.keys();
      let small = 0;
      const full = {
        ...storage,
        put: async (key: string, body: Uint8Array) => {
          if (key.endsWith('-small.jpg') && ++small === 2) throw new Error('The disk is full.');
          await storage.put(key, body);
        },
      };
      await expect(
        saveListing({ organizationId, subjectId: jordan.id }, unitId, says({ photos }), {
          client,
          now,
          storage: full,
        }),
      ).rejects.toThrow('The disk is full.');
      expect(storage.keys()).toEqual(before);
      expect(await client.listing.count({ where: { organizationId } })).toBe(0);
    }));

  it('is only for homes of the landlord', () =>
    test(async ({ client, organizationId, unitId, property, list }) => {
      const other = await listingLandlord(client, now);
      expect(await refused(other.list({}, { unit: unitId }))).toEqual([
        ...[undefined, 'Home not found.'],
      ]);
      expect(await listingDraft(other.organizationId, unitId, client)).toBeNull();
      await client.property.update({ where: { id: property.id }, data: { archivedAt: now } });
      expect(await refused(list())).toEqual([undefined, 'Home not found.']);
      expect(await listingDraft(organizationId, unitId, client)).toBeNull();
    }));

  it('starts with what is known of the home', () =>
    test(async ({ client, organizationId, unitId, property }) => {
      expect(await listingDraft(organizationId, unitId, client)).toEqual({
        ...{ rentCents: 0, depositCents: null, moveInFeeCents: null, freeOn: null, pets: null },
        ...{ text: '', phone: '', showsAddress: true, photos: [], chosen: [], depositCap: null },
      });
      await client.unit.update({ where: { id: unitId }, data: { marketRent: '1900' } });
      await client.property.update({ where: { id: property.id }, data: { state: 'KS' } });
      const draft = (await listingDraft(organizationId, unitId, client))!;
      expect(draft).toMatchObject({ rentCents: 190_000, depositCents: 190_000 });
      expect(draft.depositCap).toMatchObject({ state: 'Kansas', months: expect.any(Number) });
      await client.unit.update({ where: { id: unitId }, data: { listedRent: '1850' } });
      expect(await listingDraft(organizationId, unitId, client)).toMatchObject({
        rentCents: 185_000,
      });
    }));

  describe('questions', () => {
    const about = async ({ list, client }: ListingLandlord & { client: PrismaClient }) => {
      const found = await openHome(...partsOf((await list()).href), client);
      if (!found?.home) throw new Error('Not offered');
      return found.listing;
    };

    it('come once, and not without end', () =>
      test(async (at) => {
        const { client } = at;
        const listing = await about(at);
        const ask = (over = {}, on = now) =>
          askQuestion(listing, asking(over), { client, now: on });
        const id = await ask();
        expect(await client.listingQuestion.findUnique({ where: { id: id! } })).toMatchObject({
          ...{ name: 'Grace Turner', email: 'grace@example.com', phone: null, text: 'Two cars?' },
          ...{ createdAt: now, answeredAt: null },
        });
        expect(await ask()).toBeNull();
        expect(await ask({ email: 'owen@example.com' })).not.toBeNull();
        for (const text of ['A?', 'B?', 'C?', 'D?']) expect(await ask({ text })).not.toBeNull();
        const full = [undefined, 'That’s too many questions for one day. Try again tomorrow.'];
        expect(await refused(ask({ text: 'E?' }))).toEqual(full);
        // Everybody together, too.
        for (let count = 6; count < 40; count++)
          await ask({ email: `somebody${count}@example.com` });
        expect(await refused(ask({ email: 'one-more@example.com' }))).toEqual(full);
        expect(await ask({}, later(1.01))).not.toBeNull();
      }));

    it('wait in the order they came, before those that were answered', () =>
      test(async (at) => {
        const { client, organizationId, unitId } = at;
        const listing = await about(at);
        const ids: string[] = [];
        for (let day = 0; day < 9; day++)
          ids.push(
            (await askQuestion(listing, asking({ text: `${day}`, phone: '5125550188' }), {
              client,
              now: later(day),
            }))!,
          );
        for (const id of ids.slice(2))
          await markAnswered(organizationId, id, true, { client, now: later(20) });
        await markAnswered(organizationId, ids[8], false, { client });
        const texts = async (since = new Date(0)) =>
          (
            (await questionsOn(organizationId, [unitId], () => since, client)).get(unitId) ?? []
          ).map(({ text, answered }) => `${text}${answered ? ' answered' : ''}`);
        expect(await texts()).toEqual([
          ...['0', '1', '8', '7 answered', '6 answered', '5 answered', '4 answered', '3 answered'],
        ]);
        // What was asked before the last tenants moved in is history.
        expect(await texts(later(5))).toEqual(['8', '7 answered', '6 answered', '5 answered']);
        const [first] = (await questionsOn(organizationId, [unitId], () => now, client)).get(
          unitId,
        )!;
        expect(first).toEqual({
          ...{ id: ids[0], name: 'Grace Turner', email: 'grace@example.com', phone: '5125550188' },
          ...{ text: '0', asked: '2026-12-24', answered: false },
        });

        // Nobody else can do anything about them.
        expect(await refused(markAnswered('somebody-else', ids[0], true, { client }))).toEqual([
          ...[undefined, 'Question not found.'],
        ]);
        await removeQuestion('somebody-else', ids[0], client);
        expect(await texts()).toContain('0');
        await removeQuestion(organizationId, ids[0], client);
        expect(await texts()).not.toContain('0');
      }));
  });

  it('is in Homes and Leasing until somebody has signed', () =>
    test(async (at) => {
      const { client, organizationId, unitId, lease, list, home } = at;
      const day = later(6);
      const seen = async () => {
        const homes = await loadHomes(manager(organizationId), day, { client });
        const { openings, page, today } = await loadLeasing(manager(organizationId), day, {
          client,
        });
        const opening = openings.find((one) => one.home.id === unitId);
        const { listed, asked } = allHomes(homes).find(({ id }) => id === unitId)!;
        return { listed, asked, page, opening, row: opening && rowOf(opening, today) };
      };
      expect(await seen()).toMatchObject({
        ...{ listed: null, asked: null, page: null },
        ...{ opening: { listing: null, questions: [] }, row: { text: 'Vacant' } },
      });
      const { href } = await list();
      const [landlord, slug] = partsOf(href);
      const found = await openHome(landlord, slug, client);
      if (!found?.home) throw new Error('Not offered');
      for (const [text, on] of [
        ['Before them', d('2025-01-01')],
        ['Two cars?', later(1)],
        ['A dog?', later(2)],
      ] as const)
        await askQuestion(found.listing, asking({ text }), { client, now: on });
      const old = { startDate: d('2025-02-01'), endDate: d('2026-11-30'), term: 'FIXED' as const };
      await lease({ ...old, unitId, status: 'ENDED', signedAt: d('2025-01-20') });
      expect(await seen()).toMatchObject({
        listed: '2026-12-24',
        asked: { count: 2, since: '2026-12-25' },
        page: `/rent/${landlord}`,
        opening: {
          listing: { since: '2026-12-24', landlord, home: { slug } },
          questions: [{ text: 'Two cars?' }, { text: 'A dog?' }],
        },
        row: { at: 0, text: 'Listed · 2 questions', act: { kind: 'questions', label: 'Answer' } },
      });

      const next = { startDate: d('2027-01-15'), endDate: d('2027-12-31'), term: 'FIXED' as const };
      await lease({ ...next, unitId, signedAt: later(4) });
      expect(await seen()).toMatchObject({
        ...{ listed: null, opening: { listing: null }, row: { at: 4 } },
      });

      // One with tenants who stay is there as long as everybody can see it.
      const taken = await home();
      await lease({ unitId: taken, signedAt: d('2025-08-20') });
      const inLeasing = async () =>
        (await loadLeasing(manager(organizationId), day, { client })).openings.some(
          (one) => one.home.id === taken && one.group === 'fill',
        );
      expect(await inLeasing()).toBe(false);
      await list({}, { unit: taken });
      expect(await inLeasing()).toBe(true);
    }));
});

const asking = (over = {}) => ({
  ...{ name: 'Grace Turner', email: 'grace@example.com', phone: '', text: 'Two cars?' },
  ...over,
});
