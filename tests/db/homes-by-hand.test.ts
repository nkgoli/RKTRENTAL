import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import { afterAll, describe, expect, it } from 'vitest';
import { connect } from '@/lib/db/connect';
import { loadHomes } from '@/lib/homes/load';
import { openParts, openSince } from '@/lib/listings/offered';
import { listingDraft } from '@/lib/listings/store';
import { loadMoney } from '@/lib/money/load';
import { propertiesDb } from '@/lib/properties/data';
import { deletePlace, loadRemoval, type Place } from '@/lib/properties/removal';
import type { UnitInput } from '@/lib/properties/validation';
import { manager } from '../support/team';
import { d } from './landlord';
import { listingLandlord } from './listing-landlord';
import { rolledBack } from './rolled-back';
import { whileOpen } from './while-open';

const now = new Date('2026-12-27T15:00:00.000Z');
const later = new Date('2026-12-28T09:00:00.000Z');
const JORDAN = { id: 'jordan', name: 'Jordan Mills' };
const CASEY = { id: 'casey', name: 'Casey Holt' };
const GONE = { ok: false, errors: { _form: 'Unit not found' } };

/** Every fact of a home, none of them as it was. */
const facts = (over: Partial<UnitInput> = {}): UnitInput => ({
  ...{ number: '7', bedrooms: 3, bathrooms: 1.5, squareFeet: 1100, floor: 2 },
  ...{ listedRent: 1950, marketRent: 2000.5, amenities: ['Parking', 'Dishwasher'] },
  ...{ hasBalconyPatio: true, status: 'TURNOVER' },
  ...over,
});

/** A landlord with an empty home in Maple Court, and what a manager does with it. */
async function office(client: PrismaClient) {
  const h = await listingLandlord(client, now);
  const { organizationId, property } = h;
  const db = propertiesDb(organizationId, client);
  const read = (id: string) => client.unit.findUniqueOrThrow({ where: { id } });
  const place = { street: '18 Elm St', city: 'Austin', state: 'TX', postalCode: '78701' };
  const input = {
    ...{ name: 'Elm House', type: 'MULTI_UNIT' as const, ...place, yearBuilt: 1950 },
    ...{ hasSharedLaundry: false, isFloodZone: false, ownerId: null, unitCount: 0 },
  };
  return {
    ...{ ...h, client, db, read, input },
    building: { propertyId: property.id } satisfies Place as Place,
    unit: { unitId: h.unitId } satisfies Place as Place,
    /** The units of a property as they are named in it, and whether one is the house itself. */
    units: async (propertyId: string) =>
      (await client.unit.findMany({ where: { propertyId }, orderBy: { createdAt: 'asc' } })).map(
        ({ number, isImplicit, status }) => [number, isImplicit, status],
      ),
    /** Whether strangers can see the page of a home. */
    isListed: async (unitId: string) =>
      Boolean(
        openSince(await client.listing.findFirstOrThrow({ where: { unitId }, select: openParts })),
      ),
    removal: (what: Place) => loadRemoval(organizationId, what, client),
    remove: (what: Place, named: string[]) =>
      deletePlace(organizationId, what, named, { client, remove: h.storage.delete }),
    /** Something broken in the home, or in none of them. */
    repair: (tx: Prisma.TransactionClient = client, unitId: string | null = h.unitId) =>
      tx.maintenanceRequest.create({
        data: { organizationId, propertyId: property.id, unitId, title: 'Leak' },
      }),
    /** Something written down about the home, or about none of them. */
    note: (unitId: string | null = h.unitId) =>
      client.note.create({
        data: { organizationId, propertyId: property.id, unitId, authorName: 'Jo', body: 'Key' },
      }),
    invite: () =>
      client.applicationInvitation.create({
        data: {
          ...{ organizationId, unitId: h.unitId, applicantName: 'Nina Park', createdBy: 'x' },
          ...{ applicantEmail: 'nina@example.test', requestKey: randomUUID() },
          ...{ tokenHash: randomUUID(), tokenCipher: 'x', expiresAt: later },
        },
      }),
  };
}
type Office = Awaited<ReturnType<typeof office>>;

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('homes by hand (PostgreSQL)', () => {
  const [prisma, other] = [connect(), connect()];
  afterAll(() => Promise.all([prisma.$disconnect(), other.$disconnect()]));
  const test = (run: (h: Office) => Promise<void>) =>
    rolledBack(prisma, async (client) => run(await office(client)));

  describe('what a home is like', () => {
    it('can all be put right, and reads the same everywhere', () =>
      test(async ({ db, unitId, property, read }) => {
        expect(await db.getFacts(unitId)).toEqual({
          ...{ number: (await read(unitId)).number, bedrooms: 2, bathrooms: 1, squareFeet: 900 },
          ...{ floor: null, listedRent: null, marketRent: null, amenities: [] },
          ...{ hasBalconyPatio: false, status: 'VACANT' },
        });
        expect(await db.updateUnit(unitId, facts(), JORDAN, now)).toEqual({ ok: true, id: unitId });
        expect(await db.getFacts(unitId)).toEqual(facts());
        expect((await db.getUnit(property.id, unitId))!.facts).toEqual(facts());
        const units = (await db.getProperty(property.id))!.units;
        expect(units.find(({ id }) => id === unitId)!.facts).toEqual(facts());
      }));

    it('names whoever said what it could bring in, and only when that is another rent', () =>
      test(async ({ db, unitId, read }) => {
        const said = async () => {
          const unit = await read(unitId);
          return [unit.marketRentSetById, unit.marketRentSetByName, unit.marketRentSetAt];
        };
        await db.updateUnit(unitId, facts(), JORDAN, now);
        expect(await said()).toEqual(['jordan', 'Jordan Mills', now]);
        await db.updateUnit(unitId, facts({ bedrooms: 4 }), CASEY, later);
        expect(await said()).toEqual(['jordan', 'Jordan Mills', now]);
        await db.updateUnit(unitId, facts({ marketRent: 2100 }), CASEY, later);
        expect(await said()).toEqual(['casey', 'Casey Holt', later]);
        await db.updateUnit(unitId, facts({ marketRent: null }), JORDAN, now);
        expect(await said()).toEqual([null, null, null]);
      }));

    it('leaves to the lease whether somebody lives there', () =>
      test(async ({ client, db, home, lease, unitId, read }) => {
        const { unitId: rented } = await lease();
        expect((await db.getFacts(rented))!.status).toBeNull();
        // Even where it was wrong before.
        for (const status of ['OCCUPIED', 'VACANT'] as const) {
          await client.unit.update({ where: { id: rented }, data: { status } });
          await db.updateUnit(rented, facts({ status: 'TURNOVER' }), JORDAN);
          expect((await read(rented)).status).toBe('OCCUPIED');
        }
        // One that says somebody lives there though nobody does can be put right.
        const empty = await home();
        expect(await read(empty)).toMatchObject({ status: 'OCCUPIED' });
        expect((await db.getFacts(empty))!.status).toBe('VACANT');
        await db.updateUnit(empty, facts({ number: '8', status: null }), JORDAN);
        expect((await read(empty)).status).toBe('OCCUPIED');
        await db.updateUnit(empty, facts({ number: '8', status: 'VACANT' }), JORDAN);
        expect((await read(empty)).status).toBe('VACANT');
        // What was not asked stays.
        await db.updateUnit(unitId, facts({ number: '9' }), JORDAN);
        await db.updateUnit(unitId, facts({ number: null, status: null }), JORDAN);
        expect(await read(unitId)).toMatchObject({ number: '9', status: 'TURNOVER' });
      }));

    it('can be changed while it is archived, and it stays archived', () =>
      test(async ({ db, unitId, read }) => {
        await db.setUnitArchived(unitId, true);
        expect((await db.getFacts(unitId))!.status).toBeNull();
        await db.updateUnit(unitId, facts({ status: 'VACANT' }), JORDAN);
        expect(await read(unitId)).toMatchObject({ bedrooms: 3, status: 'ARCHIVED' });
      }));

    it('gives no two units of a building the same number', () =>
      test(async ({ db, home, unitId, property, read }) => {
        const taken = (await read(await home())).number;
        const before = await read(unitId);
        const refused = {
          ok: false,
          errors: { number: 'This property already has a unit with that number' },
        };
        expect(await db.updateUnit(unitId, facts({ number: taken }), JORDAN)).toEqual(refused);
        expect(await read(unitId)).toEqual(before);
        expect(await db.createUnit(property.id, facts({ number: taken }), JORDAN)).toEqual(refused);
      }));

    it('has no number where the home is a house', () =>
      test(async ({ client, db, input, units }) => {
        const elm = await db.createProperty({ ...input, type: 'SINGLE_UNIT' });
        const { id: propertyId } = elm as { id: string };
        const { id } = await client.unit.findFirstOrThrow({ where: { propertyId } });
        expect(await db.getFacts(id)).toMatchObject({ number: null, status: 'VACANT' });
        expect(await db.updateUnit(id, facts({ number: '5' }), JORDAN)).toMatchObject({ ok: true });
        expect(await units(propertyId)).toEqual([['Whole property', true, 'TURNOVER']]);
      }));

    it('is the landlord’s own', () =>
      test(async ({ client, unitId, property, read }) => {
        const [before, theirs] = [await read(unitId), await office(client)];
        expect(await theirs.db.getFacts(unitId)).toBeNull();
        expect(await theirs.db.updateUnit(unitId, facts(), CASEY)).toEqual(GONE);
        expect(await theirs.db.setUnitArchived(unitId, true)).toEqual(GONE);
        const notFound = { ok: false, errors: { _form: 'Property not found' } };
        expect(await theirs.db.setPropertyArchived(property.id, true)).toEqual(notFound);
        for (const place of [{ unitId }, { propertyId: property.id }]) {
          expect(await theirs.removal(place)).toBeNull();
          expect(await theirs.remove(place, [])).toBeNull();
        }
        expect(await read(unitId)).toEqual(before);
      }));

    it('is said of a new unit as well', () =>
      test(async ({ db, property, read }) => {
        const added = await db.createUnit(property.id, facts({ status: null }), JORDAN, now);
        const { number, bedrooms, status, ...unit } = await read((added as { id: string }).id);
        expect([number, bedrooms, status]).toEqual(['7', 3, 'VACANT']);
        expect(unit).toMatchObject({ hasBalconyPatio: true, marketRentSetByName: 'Jordan Mills' });
        expect(await db.createUnit(property.id, facts({ number: null }), JORDAN)).toEqual({
          ok: false,
          errors: { number: 'Unit number is required' },
        });
        await db.setPropertyArchived(property.id, true);
        expect(await db.createUnit(property.id, facts({ number: '9' }), JORDAN)).toEqual({
          ok: false,
          errors: { _form: 'Restore this property before adding units' },
        });
      }));
  });

  describe('archived homes', () => {
    it('leave every list, and come back empty', () =>
      test(async ({ client, db, organizationId, unitId, property, read, list, isListed }) => {
        await list();
        expect(await isListed(unitId)).toBe(true);
        expect(await db.setUnitArchived(unitId, true)).toEqual({ ok: true, id: unitId });
        expect((await read(unitId)).status).toBe('ARCHIVED');
        expect(await listingDraft(organizationId, unitId, client)).toBeNull();
        await expect(list()).rejects.toMatchObject({ message: 'Home not found.' });
        const seen = async () => {
          const { buildings, bare } = await loadHomes(manager(organizationId), now, { client });
          return [buildings.map(({ name, homes }) => [name, homes.length]), bare];
        };
        const money = { otherIncomeCents: 0, spentCents: 0 };
        const nothing = { repairs: [], ...money, notes: [], noteCount: 0 };
        const maple = { id: property.id, name: 'Maple Court', whole: true, ...nothing };
        expect(await seen()).toEqual([[], [maple]]);
        const homes = async () =>
          (await loadMoney(organizationId, now, client)).books.map((book) => book.homes);
        expect(await homes()).toEqual([0]);

        // Once more changes nothing.
        expect(await db.setUnitArchived(unitId, true)).toMatchObject({ ok: true });
        expect(await db.setUnitArchived(unitId, false)).toEqual({ ok: true, id: unitId });
        expect((await read(unitId)).status).toBe('VACANT');
        expect(await seen()).toEqual([[['Maple Court', 1]], []]);
        expect(await homes()).toEqual([1]);
        // Strangers see it again only once somebody offers it again.
        expect(await isListed(unitId)).toBe(false);
        await db.updateUnit(unitId, facts({ status: 'TURNOVER' }), JORDAN);
        expect(await db.setUnitArchived(unitId, false)).toMatchObject({ ok: true });
        expect((await read(unitId)).status).toBe('TURNOVER');
      }));

    it('stand in one list, by building and number, unless their whole building was put away', () =>
      test(async ({ client, db, vacant, unitId, property }) => {
        expect([await db.listArchivedUnits(), await db.countArchived()]).toEqual([[], 0]);
        const [tenth, second] = [await vacant({ number: '10' }), await vacant({ number: '2' })];
        const elm = await client.property.create({
          data: {
            ...{ organizationId: property.organizationId, name: 'Elm Row', type: 'MULTI_UNIT' },
            ...{ street: '18 Elm St', city: 'Austin', state: 'TX', postalCode: '78701' },
          },
        });
        const row = await vacant({ number: '7', propertyId: elm.id });
        for (const id of [tenth, row, second]) await db.setUnitArchived(id, true);
        const maple = { id: property.id, name: 'Maple Court' };
        expect(await db.listArchivedUnits()).toEqual([
          { id: row, number: '7', property: { id: elm.id, name: 'Elm Row' } },
          { id: second, number: '2', property: maple },
          { id: tenth, number: '10', property: maple },
        ]);
        expect(await db.countArchived()).toBe(3);
        const theirs = await office(client);
        expect([await theirs.db.listArchivedUnits(), await theirs.db.countArchived()]).toEqual([
          ...[[], 0],
        ]);

        // A building that was put away stands for all of its units.
        await db.setPropertyArchived(property.id, true);
        expect((await db.listArchivedUnits()).map(({ id }) => id)).toEqual([row]);
        expect(await db.countArchived()).toBe(2);
        const { properties } = await db.listProperties({ filter: 'archived' });
        expect(properties.map(({ name }) => name)).toEqual(['Maple Court']);
        await db.setPropertyArchived(property.id, false);
        expect(await db.countArchived()).toBe(3);
        for (const id of [tenth, row, second]) await db.setUnitArchived(id, false);
        expect(await db.countArchived()).toBe(0);
        expect((await client.unit.findUniqueOrThrow({ where: { id: unitId } })).status).toBe(
          'VACANT',
        );
      }));

    it('are none that somebody has a lease for', () =>
      test(async ({ client, db, lease, property, read }) => {
        const { id, unitId } = await lease();
        expect(await db.setUnitArchived(unitId, true)).toEqual({
          ok: false,
          errors: { _form: 'End the active lease before archiving this unit' },
        });
        expect(await db.setPropertyArchived(property.id, true)).toEqual({
          ok: false,
          errors: { _form: '1 active lease must end before this property can be archived' },
        });
        expect((await read(unitId)).status).toBe('OCCUPIED');
        await client.lease.update({ where: { id }, data: { status: 'ENDED' } });
        const maple = { ok: true, id: property.id };
        expect(await db.setPropertyArchived(property.id, true)).toEqual(maple);
        expect(await db.setPropertyArchived(property.id, false)).toEqual(maple);
        expect(await db.setUnitArchived(unitId, true)).toMatchObject({ ok: true });
        // One that has a lease all the same is somebody's home again.
        await client.lease.update({ where: { id }, data: { status: 'ACTIVE' } });
        await db.setUnitArchived(unitId, false);
        expect((await read(unitId)).status).toBe('OCCUPIED');
      }));

    it('close their own page, or those of a whole property, and they stay closed', () =>
      test(async ({ client, db, input, list, vacant, unitId, property, isListed }) => {
        const elm = (await db.createProperty(input)) as { id: string };
        const [second, third] = [await vacant({ number: '2' }), await vacant({ number: '3' })];
        const homes = [unitId, second, third, await vacant({ propertyId: elm.id })];
        for (const unit of homes) await list({}, { unit });
        const theirs = await office(client);
        await theirs.list();
        const listed = async () => {
          const pages = [];
          for (const id of homes) pages.push(await isListed(id));
          return [...pages, await theirs.isListed(theirs.unitId)];
        };
        expect(await listed()).toEqual([true, true, true, true, true]);
        await db.setUnitArchived(second, true);
        expect(await listed()).toEqual([true, false, true, true, true]);
        await db.setPropertyArchived(property.id, true);
        await db.setPropertyArchived(property.id, false);
        expect(await listed()).toEqual([false, false, false, true, true]);
        expect((await db.getProperty(property.id))!.archived).toBe(false);
      }));

    it('are archived with their property where they are a house, but come back alone', () =>
      test(async ({ client, db, input, units }) => {
        const elm = (await db.createProperty({ ...input, type: 'SINGLE_UNIT' })) as { id: string };
        const { id } = await client.unit.findFirstOrThrow({ where: { propertyId: elm.id } });
        expect(await db.setUnitArchived(id, true)).toEqual(GONE);
        expect(await units(elm.id)).toEqual([['Whole property', true, 'VACANT']]);
        await client.unit.update({ where: { id }, data: { status: 'ARCHIVED' } });
        expect(await db.setUnitArchived(id, false)).toMatchObject({ ok: true });
        expect(await units(elm.id)).toEqual([['Whole property', true, 'VACANT']]);
      }));

    it('can be taken off and put back while a lease begins, one after the other', async () => {
      const h = await office(prisma);
      try {
        for (const archive of [
          () => propertiesDb(h.organizationId, other).setUnitArchived(h.unitId, true),
          () => propertiesDb(h.organizationId, other).setPropertyArchived(h.property.id, true),
        ]) {
          await prisma.lease.deleteMany({ where: { organizationId: h.organizationId } });
          const answer = await whileOpen(
            prisma,
            async (tx) => {
              await tx.unit.update({ where: { id: h.unitId }, data: { status: 'OCCUPIED' } });
              await tx.lease.create({
                data: {
                  ...{ organizationId: h.organizationId, unitId: h.unitId, monthlyRent: '1000' },
                  ...{ startDate: d('2027-01-01'), endDate: d('2027-12-31'), status: 'ACTIVE' },
                  deposit: '0',
                },
              });
            },
            archive,
          );
          expect(answer).toMatchObject({ ok: false });
          expect((await h.read(h.unitId)).status).toBe('OCCUPIED');
        }
      } finally {
        await prisma.organization.delete({ where: { id: h.organizationId } });
      }
    });
  });

  describe('a building that becomes a house', () => {
    it('is its one unit, which keeps everything but its number', () =>
      test(async ({ db, input, units }) => {
        const elm = (await db.createProperty({ ...input, unitCount: 1 })) as { id: string };
        await db.updateProperty(elm.id, { ...input, type: 'SINGLE_UNIT' }, ['type']);
        expect(await units(elm.id)).toEqual([['Whole property', true, 'VACANT']]);
        await db.updateProperty(elm.id, input, ['type']);
        expect(await units(elm.id)).toEqual([['Whole property', false, 'VACANT']]);
      }));

    it('goes together with an archived unit from the time it was a house before', () =>
      test(async ({ client, db, input, units }) => {
        const elm = (await db.createProperty({ ...input, type: 'SINGLE_UNIT' })) as { id: string };
        await db.updateProperty(elm.id, input, ['type']);
        const { id: before } = await client.unit.findFirstOrThrow({
          where: { propertyId: elm.id },
        });
        await db.setUnitArchived(before, true);
        await db.createUnit(elm.id, facts({ number: 'A' }), JORDAN);
        await db.updateProperty(elm.id, { ...input, type: 'SINGLE_UNIT' }, ['type']);
        expect(await units(elm.id)).toEqual([
          ['Whole property', false, 'ARCHIVED'],
          ['A', true, 'TURNOVER'],
        ]);
      }));

    it('takes over what was written about all of the building', () =>
      test(async ({ client, db, input, organizationId, property, unitId, note }) => {
        await note(null);
        await note();
        const about = async () =>
          (await client.note.findMany({ where: { organizationId } })).map((one) => one.unitId);
        expect((await about()).toSorted()).toEqual([null, unitId].toSorted());
        await db.updateProperty(property.id, { ...input, type: 'SINGLE_UNIT' }, ['type']);
        expect(await about()).toEqual([unitId, unitId]);
      }));

    it('takes over what was broken in all of the building, with its photos', () =>
      test(async ({ client, db, input, organizationId, photo, property, unitId, repair }) => {
        const [roof, tap] = [await repair(client, null), await repair()];
        const its = { unitId: null, propertyId: property.id };
        const shot = await photo('Roof', its);
        await client.maintenancePhoto.create({
          data: {
            ...{ organizationId, maintenanceRequestId: roof.id, documentId: shot },
            ...{ storageKey: randomUUID(), sizeBytes: 1, mimeType: 'image/jpeg' },
          },
        });
        // The front of the building is no picture of a repair.
        const front = await photo('Front', its);
        const at = async () => {
          const [repairs, files] = [
            await client.maintenanceRequest.findMany({ where: { organizationId } }),
            await client.document.findMany({ where: { id: { in: [shot, front] } } }),
          ];
          return {
            repairs: [roof, tap].map(({ id }) => repairs.find((one) => one.id === id)!.unitId),
            files: [shot, front].map((id) => {
              const file = files.find((one) => one.id === id)!;
              return [file.unitId, file.propertyId];
            }),
          };
        };
        const all = [null, property.id];
        expect(await at()).toEqual({ repairs: [null, unitId], files: [all, all] });
        await db.updateProperty(property.id, { ...input, type: 'SINGLE_UNIT' }, ['type']);
        expect(await at()).toEqual({
          repairs: [unitId, unitId],
          files: [[unitId, null], all],
        });
      }));

    it('has a home, whether or not a unit is left', () =>
      test(async ({ client, db, input, units }) => {
        const house = { ...input, type: 'SINGLE_UNIT' as const };
        // Without any unit, or with only archived ones, it begins as an empty house.
        const [none, archived] = [
          (await db.createProperty(input)) as { id: string },
          (await db.createProperty({ ...input, unitCount: 1 })) as { id: string },
        ];
        await client.unit.updateMany({
          where: { propertyId: archived.id },
          data: { status: 'ARCHIVED' },
        });
        for (const { id } of [none, archived]) await db.updateProperty(id, house, ['type']);
        expect(await units(none.id)).toEqual([['Whole property', true, 'VACANT']]);
        expect(await units(archived.id)).toEqual([
          ['1', false, 'ARCHIVED'],
          ['Whole property', true, 'VACANT'],
        ]);
        // What it was before it had units comes back.
        await db.updateProperty(none.id, input, ['type']);
        await client.unit.updateMany({
          where: { propertyId: none.id },
          data: { status: 'ARCHIVED', bedrooms: 4 },
        });
        await db.updateProperty(none.id, house, ['type']);
        expect(await units(none.id)).toEqual([['Whole property', true, 'VACANT']]);
      }));

    it('is no house any more once it has units, not even one that was put away', () =>
      test(async ({ client, db, input, units }) => {
        const elm = (await db.createProperty({ ...input, type: 'SINGLE_UNIT' })) as { id: string };
        await client.unit.updateMany({
          where: { propertyId: elm.id },
          data: { status: 'ARCHIVED' },
        });
        await db.updateProperty(elm.id, input, ['type']);
        expect(await units(elm.id)).toEqual([['Whole property', false, 'ARCHIVED']]);
      }));

    it('has a laundry and a flood zone like any other', () =>
      test(async ({ db, input }) => {
        const wet = { ...input, hasSharedLaundry: true, isFloodZone: true };
        const { id } = (await db.createProperty(wet)) as { id: string };
        const read = async () => {
          const { hasSharedLaundry, isFloodZone } = (await db.getProperty(id))!;
          return [hasSharedLaundry, isFloodZone];
        };
        expect(await read()).toEqual([true, true]);
        await db.updateProperty(id, input, ['isFloodZone']);
        expect(await read()).toEqual([true, false]);
        await db.updateProperty(id, input, ['name']);
        expect(await read()).toEqual([true, false]);
      }));
  });

  describe('a home that was added by mistake', () => {
    it('is deleted with everything that is only about it', () =>
      test(async (h) => {
        const { client, organizationId, unit, unitId, property, vacant, photo, list, storage } = h;
        const second = await vacant();
        const [kitchen, front] = [
          await photo('Kitchen'),
          await photo('Front', { unitId: null, propertyId: property.id }),
        ];
        await photo('Plan.pdf', { kind: 'OTHER', mimeType: 'application/pdf' });
        await photo('Bath', { unitId: second });
        await list({ photos: [kitchen, front] });
        await list({ photos: [front] }, { unit: second });
        const { id: listingId } = await client.listing.findFirstOrThrow({ where: { unitId } });
        for (const name of ['Rohan', 'Olivia'])
          await client.listingQuestion.create({
            data: { organizationId, listingId, name, email: `${name}@example.test`, text: 'Pets?' },
          });
        await h.invite();
        await client.applicationGroup.create({ data: { organizationId, unitId } });
        for (const about of [unitId, unitId, second, null]) await h.note(about);
        const gone = ['1 photo', '1 file', '1 listing', '2 questions', '1 invitation', '2 notes'];
        expect(await h.removal(unit)).toEqual({ kept: [], gone });
        // Nothing that the question didn't name.
        for (const named of [[], gone.slice(1), [...gone, '1 lease']])
          expect(await h.remove(unit, named)).toEqual({ removal: { kept: [], gone } });
        // Two photos and a plan, two photos of the one listing and one of the other, in two sizes each.
        expect(storage.keys()).toHaveLength(4 + 2 * 3);
        expect(await h.remove(unit, gone)).toEqual({ deleted: true });
        expect(await client.unit.findMany({ where: { organizationId } })).toMatchObject([
          { id: second },
        ]);
        const notes = await client.note.findMany({ where: { organizationId } });
        expect(notes.map((one) => one.unitId).toSorted()).toEqual([null, second].toSorted());
        const left = await client.document.findMany({ where: { organizationId } });
        expect(left.map(({ name }) => name).sort()).toEqual(['Bath', 'Front']);
        const [shown] = await client.listingPhoto.findMany({ where: { organizationId } });
        expect(storage.keys()).toEqual(
          [
            ...left.map(({ storageKey }) => storageKey),
            ...['large', 'small'].map(
              (size) => `org/${organizationId}/listing/${shown.id}-${size}.jpg`,
            ),
          ].sort(),
        );
        // A second time there is nothing to delete.
        expect(await h.remove(unit, gone)).toBeNull();
        expect(await h.removal(unit)).toBeNull();
      }));

    it('takes a whole property along, with its units, rules and analysis', () =>
      test(async (h) => {
        const { client, organizationId, building, unitId, property, photo, list, storage } = h;
        const second = await h.vacant({ status: 'ARCHIVED' });
        await photo('Bath', { unitId: second });
        const front = await photo('Front', { unitId: null, propertyId: property.id });
        await list({ photos: [front] });
        const rule = (title: string, propertyId: string | null, over = {}) =>
          client.houseRule.create({
            data: {
              ...{ organizationId, propertyId, title, text: '', startsOn: d('2027-01-01') },
              ...{ sendKey: randomUUID(), ...over },
            },
          });
        const [pool, old, everywhere] = [
          await rule('Pool', property.id),
          await rule('Old', property.id, { removedAt: now }),
          await rule('Everywhere', null),
        ];
        for (const { id, title } of [pool, old, everywhere])
          await photo(`${title}.pdf`, { unitId: null, houseRuleId: id, kind: 'NOTICE' });
        await client.roiAnalysisState.create({
          data: { organizationId, propertyId: property.id, status: 'DRAFT', payload: {} },
        });
        const theirs = await office(client);
        await theirs.photo('Theirs');
        for (const about of [unitId, second, null]) await h.note(about);
        const gone = [
          ...['2 units', '2 photos', '1 listing', '1 house rule', '3 notes', '1 ROI analysis'],
        ];
        expect(await h.removal(building)).toEqual({ kept: [], gone });
        expect(await h.remove(building, gone)).toEqual({ deleted: true });
        const where = { organizationId };
        expect(await client.property.count({ where })).toBe(0);
        expect(await client.unit.count({ where: { id: { in: [unitId, second] } } })).toBe(0);
        expect(await client.houseRule.findMany({ where })).toMatchObject([{ id: everywhere.id }]);
        expect(await client.note.count({ where })).toBe(0);
        const left = await client.document.findMany({ where });
        expect(left.map(({ name }) => name)).toEqual(['Everywhere.pdf']);
        expect(storage.keys()).toEqual([left[0].storageKey]);
        expect(theirs.storage.keys()).toHaveLength(1);
      }));

    it('is a house as a whole', () =>
      test(async ({ client, db, input, remove, removal }) => {
        const elm = (await db.createProperty({ ...input, type: 'SINGLE_UNIT' })) as { id: string };
        const { id: unitId } = await client.unit.findFirstOrThrow({
          where: { propertyId: elm.id },
        });
        expect(await removal({ unitId })).toBeNull();
        expect(await remove({ unitId }, [])).toBeNull();
        expect(await removal({ propertyId: elm.id })).toEqual({ kept: [], gone: [] });
        expect(await remove({ propertyId: elm.id }, [])).toEqual({ deleted: true });
        expect(await client.unit.count({ where: { id: unitId } })).toBe(0);
      }));

    it('stays where something tells of people or of money', () =>
      test(async (h) => {
        const { client, organizationId, unit, building, unitId, property, lease } = h;
        await h.photo('Kitchen');
        const applicant = {
          ...{ organizationId, unitId, applicantName: 'Nina Park' },
          applicantEmail: 'nina@example.test',
        };
        const its = { organizationId, propertyId: property.id };
        const cost = { ...its, category: 'REPAIRS', amount: '80' } as const;
        const income = { ...its, category: 'LAUNDRY', amount: '80' } as const;
        const ended = { unitId, status: 'ENDED' } as const;
        const about: [string, () => Promise<unknown>][] = [
          ['2 leases', () => lease(ended).then(() => lease({ ...ended, status: 'TERMINATED' }))],
          ['1 lease draft', () => lease({ unitId, status: 'DRAFT', eSignStatus: 'NOT_SENT' })],
          ['1 repair', () => h.repair()],
          ['1 application', () => client.application.create({ data: applicant })],
        ];
        const kept: string[] = [];
        for (const [said, add] of about) {
          await add();
          kept.push(said);
          expect(await h.removal(unit)).toEqual({ kept, gone: ['1 photo'] });
        }
        const money: typeof about = [
          ['1 cost', () => client.expense.create({ data: { ...cost, occurredOn: now } })],
          [
            '1 repeating cost',
            () => client.repeatingCost.create({ data: { ...cost, everyMonths: 1, startsOn: now } }),
          ],
          [
            '1 income entry',
            () => client.otherIncome.create({ data: { ...income, receivedOn: now } }),
          ],
          [
            '1 repeating income entry',
            () =>
              client.repeatingIncome.create({
                data: { ...income, everyMonths: 1, startsOn: now },
              }),
          ],
          ['1 loan', () => client.mortgage.create({ data: { ...its, monthlyPayment: '900' } })],
          [
            '1 owner payout',
            () =>
              client.payout.create({
                data: { ...its, provider: 'manual', amount: '700', status: 'PAID' },
              }),
          ],
        ];
        for (const [said, add] of money) {
          await add();
          kept.push(said);
          expect(await h.removal(building)).toEqual({ kept, gone: ['1 unit', '1 photo'] });
        }
        // What was spent on one of them, or came in for it, keeps that one as well.
        expect((await h.removal(unit))!.kept).toEqual(kept.slice(0, about.length));
        await client.expense.create({ data: { ...cost, unitId, occurredOn: now } });
        await client.repeatingCost.create({
          data: { ...cost, unitId, everyMonths: 1, startsOn: now },
        });
        await client.otherIncome.create({ data: { ...income, unitId, receivedOn: now } });
        await client.repeatingIncome.create({
          data: { ...income, unitId, everyMonths: 1, startsOn: now },
        });
        const own = ['1 cost', '1 repeating cost', '1 income entry', '1 repeating income entry'];
        expect((await h.removal(unit))!.kept.slice(about.length)).toEqual(own);
        kept.splice(
          ...([about.length, own.length, '2 costs', '2 repeating costs'] as const),
          ...['2 income entries', '2 repeating income entries'],
        );
        // What is broken in none of its homes counts with the others, and keeps no home.
        await h.repair(client, null);
        const [homes, both] = [kept, kept.map((one) => (one === '1 repair' ? '2 repairs' : one))];
        expect(await h.removal(building)).toMatchObject({ kept: both });
        expect((await h.removal(unit))!.kept).toEqual([...homes.slice(0, about.length), ...own]);
        for (const [place, gone] of [
          [unit, ['1 photo']],
          [building, ['1 unit', '1 photo']],
        ] as const) {
          const answer = await h.remove(place, [...gone]);
          expect(answer).toEqual({ removal: await h.removal(place) });
        }
        expect(await client.document.count({ where: { organizationId } })).toBe(1);
        expect(h.storage.keys()).toHaveLength(1);
      }));

    it('stays for a repair of its own, with every home empty', () =>
      test(async (h) => {
        await h.repair(h.client, null);
        const answer = { kept: ['1 repair'], gone: ['1 unit'] };
        expect(await h.removal(h.building)).toEqual(answer);
        expect(await h.remove(h.building, answer.gone)).toEqual({ removal: answer });
        expect(await h.removal(h.unit)).toEqual({ kept: [], gone: [] });
        expect(await h.remove(h.unit, [])).toEqual({ deleted: true });
        expect(await h.removal(h.building)).toEqual({ kept: ['1 repair'], gone: [] });
      }));

    it('stays when somebody is just adding something to it', async () => {
      const h = await office(prisma);
      const { organizationId, unit, building, property } = h;
      const options = { client: other, remove: h.storage.delete };
      try {
        const cases: [Place, string[], (tx: Prisma.TransactionClient) => Promise<unknown>][] = [
          [unit, [], (tx) => h.repair(tx)],
          [
            building,
            ['1 unit'],
            (tx) =>
              tx.expense.create({
                data: {
                  ...{ organizationId, propertyId: property.id, category: 'REPAIRS' },
                  ...{ amount: '80', occurredOn: now },
                },
              }),
          ],
        ];
        for (const [place, named, add] of cases) {
          const answer = await whileOpen(prisma, add, () =>
            deletePlace(organizationId, place, named, options),
          );
          const now = await loadRemoval(organizationId, place, prisma);
          expect(now!.kept).not.toEqual([]);
          expect(answer).toEqual({ removal: now });
        }
      } finally {
        await prisma.organization.delete({ where: { id: organizationId } });
      }
    });

    it('is gone for whoever wants to add something while it is deleted', async () => {
      const h = await office(prisma);
      const { organizationId, unitId } = h;
      try {
        const answer = await whileOpen(
          prisma,
          (tx) => tx.unit.delete({ where: { id: unitId } }),
          () => h.repair(other).catch((error: { code?: string }) => error.code),
        );
        expect(answer).toBe('P2003');
        expect(await prisma.maintenanceRequest.count({ where: { organizationId } })).toBe(0);
      } finally {
        await prisma.organization.delete({ where: { id: organizationId } });
      }
    });
  });
});
