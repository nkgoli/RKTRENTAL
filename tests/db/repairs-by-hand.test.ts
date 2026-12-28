import type { Prisma, PrismaClient } from '@prisma/client';
import { afterAll, describe, expect, it } from 'vitest';
import { loadTenantRepairs } from '@/app/(tenant)/repairs/data';
import type { AuthSession } from '@/lib/auth/session';
import { connect } from '@/lib/db/connect';
import { changeRepair, type RepairChange } from '@/lib/maintenance/change';
import { changeComment, deleteComment } from '@/lib/maintenance/comments';
import { eventLabel, serializeMaintenanceEditor } from '@/lib/maintenance/editor';
import { loadRepairPlaces } from '@/lib/maintenance/places';
import { deleteRepair, loadRepairRemoval } from '@/lib/maintenance/remove';
import { createRequestAsManager, getMaintenanceEditor } from '@/lib/maintenance/service';
import { propertiesDb } from '@/lib/properties/data';
import { readTenantUnitPhoto } from '@/lib/tenant-portal';
import { d } from './landlord';
import { listingLandlord } from './listing-landlord';
import { rolledBack } from './rolled-back';
import { whileOpen } from './while-open';

/** Repairs that a manager puts right: every part of one, where it is, what was written, and all of it. */
const now = new Date('2026-12-28T15:00:00.000Z');
const later = new Date('2026-12-28T17:30:00.000Z');
const noon = (day: string) => new Date(`${day}T12:00:00.000Z`);

/** Maple Court with Dana in 102 and Sam in 103, an empty 101, and a house next to it. */
async function office(client: PrismaClient) {
  const h = await listingLandlord(client, now);
  const { organizationId, property, unitId: empty } = h;
  const who = (
    { id, name, role }: { id: string; name: string; role: string },
    more: Partial<AuthSession> = {},
  ) =>
    ({ organizationId, subjectId: id, name, role, areas: [], ...more }) as unknown as AuthSession;
  const jordan = who(h.jordan);
  const robin = who(await h.manager('Robin', { role: 'HELPER', areas: ['REPAIRS'] }), {
    areas: ['REPAIRS'],
  });
  const resident = async (name: string) => {
    const account = await h.manager(name, { role: 'TENANT' });
    const tenantId = await h.tenant(name);
    await client.tenant.update({ where: { id: tenantId }, data: { userId: account.id } });
    return { ...(await h.lease({ tenantId })), session: who(account, { tenantId }) };
  };
  const [dana, sam] = [await resident('Dana'), await resident('Sam')];
  const elm = await client.property.create({
    data: {
      ...{ organizationId, name: '18 Elm Street', type: 'SINGLE_UNIT', street: '18 Elm St' },
      ...{ city: 'Austin', state: 'TX', postalCode: '78701' },
      units: { create: { number: 'Whole property', isImplicit: true, status: 'VACANT' } },
    },
    include: { units: true },
  });
  const read = (id: string) => client.maintenanceRequest.findUniqueOrThrow({ where: { id } });
  type New = Partial<Parameters<typeof createRequestAsManager>[1]>;
  return {
    ...{ ...h, client, empty, jordan, robin, casey: who(h.casey), dana, sam, read },
    ...{ who, maple: property.id, elm: elm.id, house: elm.units[0].id },
    add: async (over: New = {}, by = jordan) =>
      (
        await createRequestAsManager(
          by,
          { at: { unitId: empty }, title: 'Leak', ...over },
          { client, now },
        )
      ).id,
    /** One that Dana sent from their own page. */
    sent: async () => {
      const { id } = await client.maintenanceRequest.create({
        data: {
          ...{ organizationId, propertyId: property.id, unitId: dana.unitId, title: 'No heat' },
          ...{ tenantId: dana.tenantId, createdAt: noon('2026-12-26') },
          events: {
            create: { kind: 'CREATED', actorId: dana.session.subjectId, createdAt: now },
          },
        },
      });
      return id;
    },
    /** Saves it with what is changed, as the editor does. */
    save: async (id: string, change: Partial<RepairChange> = {}, by = jordan, at = later) => {
      const { title, description, priority, status, updatedAt } = await read(id);
      const all = { title, description: description ?? '', priority, status };
      return changeRepair(
        by,
        id,
        { ...all, updatedAt: updatedAt.toISOString(), ...change },
        { client, now: at },
      );
    },
    /** What its activity says, the first thing first. */
    history: async (id: string) =>
      (
        await client.maintenanceEvent.findMany({
          where: { maintenanceRequestId: id },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        })
      ).map((event) => (event.kind === 'COMMENT' ? event.body : eventLabel(event))),
    comment: async (id: string, body: string, by: AuthSession = jordan) =>
      (
        await client.maintenanceEvent.create({
          data: {
            ...{ organizationId, maintenanceRequestId: id, actorId: by.subjectId },
            ...{ kind: 'COMMENT', body, createdAt: now },
          },
        })
      ).id,
    /** Puts a photo to it: of the office on the home or the building, of a tenant on their lease. */
    photograph: async (
      id: string,
      target: Pick<Prisma.DocumentUncheckedCreateInput, 'unitId' | 'propertyId' | 'leaseId'>,
    ) => {
      const documentId = await h.photo('sink.jpg', { unitId: undefined, ...target });
      const { storageKey } = await client.document.findUniqueOrThrow({ where: { id: documentId } });
      await client.maintenancePhoto.create({
        data: {
          ...{ organizationId, maintenanceRequestId: id, documentId, storageKey },
          ...{ sizeBytes: 1000, mimeType: 'image/jpeg' },
        },
      });
      return documentId;
    },
    editor: async (id: string, by = jordan) =>
      serializeMaintenanceEditor((await getMaintenanceEditor(organizationId, id, client))!, by),
  };
}
type Office = Awaited<ReturnType<typeof office>>;

const GONE = 'This repair was removed.';
const NOT_YOURS = 'Manager access required';
const said = (message: string, field?: string) => ({ message, field });

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('repairs by hand (PostgreSQL)', () => {
  const [prisma, other] = [connect(), connect()];
  afterAll(() => Promise.all([prisma.$disconnect(), other.$disconnect()]));
  const test = (run: (h: Office) => Promise<void>) =>
    rolledBack(prisma, async (client) => run(await office(client)));

  describe('what it says', () => {
    it('can all be put right at once, and its activity tells of it', () =>
      test(async ({ add, save, read, history, editor, maple, dana }) => {
        const id = await add();
        expect(
          await save(id, {
            ...{ title: ' Kitchen sink leak ', description: ' Under it. ', priority: 'HIGH' },
            ...{ status: 'ASSIGNED', vendor: ' Keyline   Services ', bookedFor: '2027-01-05' },
            ...{ place: `property:${maple}`, tenantId: dana.tenantId, reportedOn: '2026-12-20' },
          }),
        ).toEqual({ propertyIds: [maple] });
        expect(await read(id)).toMatchObject({
          ...{ title: 'Kitchen sink leak', description: 'Under it.', priority: 'HIGH' },
          ...{ status: 'ASSIGNED', vendorName: 'Keyline Services', bookedFor: d('2027-01-05') },
          ...{ propertyId: maple, unitId: null, tenantId: dana.tenantId },
          ...{ createdAt: noon('2026-12-20'), completedAt: null },
        });
        expect(await history(id)).toEqual([
          'Reported',
          'Details updated',
          'Unit 101 → Whole building',
          'Vendor assigned · Keyline Services',
          'Booked for Jan 5, 2027',
          'New → Assigned',
        ]);
        // No two of them in the same moment, so that they stay in this order.
        const moments = (await editor(id)).events.map(({ createdAt }) => createdAt);
        expect(new Set(moments).size).toBe(6);
      }));

    it.each<[string, Partial<RepairChange>, object]>([
      ['description', { description: 'Under the sink' }, { description: 'Under the sink' }],
      ['description, now none', { description: ' ' }, { description: null }],
      ['priority', { priority: 'HIGH' }, { priority: 'HIGH' }],
      ['day it was told', { reportedOn: '2026-12-20' }, { createdAt: noon('2026-12-20') }],
    ])('is kept where only one thing is another: its %s', (_, change, kept) =>
      test(async ({ add, save, read, history }) => {
        const id = await add({ description: 'It drips' });
        const before = await read(id);
        await save(id, change);
        expect(await read(id)).toEqual({ ...before, ...kept, updatedAt: expect.any(Date) });
        expect(await history(id)).toEqual(['Reported', 'Details updated']);
      }),
    );

    it('stays as it is where the form doesn’t show it', () =>
      test(async ({ add, save, read, dana, empty }) => {
        const id = await add({ tenantId: dana.tenantId, vendor: 'Keyline' });
        await save(id, { bookedFor: '2027-01-05' });
        const before = await read(id);
        await save(id, { title: 'Drip' });
        expect(await read(id)).toEqual({
          ...before,
          title: 'Drip',
          updatedAt: expect.any(Date),
        });
        expect(before).toMatchObject({ unitId: empty, vendorName: 'Keyline', status: 'ASSIGNED' });
      }));

    it('is not written twice when nothing changed', () =>
      test(async ({ add, save, read, history, empty, maple }) => {
        const id = await add({ vendor: 'Keyline' });
        const [before, told] = [await read(id), await history(id)];
        const same = { place: `unit:${empty}`, vendor: 'KEYLINE', bookedFor: '', tenantId: '' };
        expect(await save(id, { ...same, reportedOn: '2026-12-28' })).toEqual({
          propertyIds: [maple],
        });
        expect(await read(id)).toEqual(before);
        expect(await history(id)).toEqual(told);
      }));

    it.each<[string, string | undefined, Partial<RepairChange>]>([
      ['Enter a title.', 'title', { title: '  ' }],
      ['Use up to 160 characters.', 'title', { title: 'x'.repeat(161) }],
      ['Use up to 3,000 characters.', 'description', { description: 'x'.repeat(3001) }],
      ['Choose a priority.', 'priority', { priority: 'SOON' }],
      ['Choose a status.', 'status', { status: 'LOST' }],
      ['Use up to 80 characters.', 'vendor', { vendor: 'x'.repeat(81) }],
      ['Choose where it is.', 'place', { place: '' }],
      ['Choose where it is.', 'place', { place: 'unit:elsewhere' }],
      ['Enter a date.', 'bookedFor', { status: 'ASSIGNED', bookedFor: '2027-02-30' }],
      ['Enter a date.', 'bookedFor', { status: 'ASSIGNED', bookedFor: '0027-01-05' }],
      ['Enter a date.', 'bookedFor', { status: 'ASSIGNED', bookedFor: '0202-01-05' }],
      ['Check the year.', 'bookedFor', { status: 'ASSIGNED', bookedFor: '2028-01-05' }],
      ['Enter a date.', 'finishedOn', { status: 'DONE', finishedOn: '' }],
      ['This date is in the future.', 'finishedOn', { status: 'DONE', finishedOn: '2026-12-30' }],
      ['Enter the date it was reported.', 'reportedOn', { reportedOn: '' }],
      ['The date it was reported is in the future.', 'reportedOn', { reportedOn: '2026-12-30' }],
      ['Choose a tenant who lives there.', 'tenantId', { tenantId: 'nobody' }],
      [
        'Refresh this repair before saving. Your changes are still here.',
        undefined,
        { updatedAt: 'then' },
      ],
    ])('is refused with "%s" at %s', (message, field, change) =>
      test(async ({ add, save, read, history }) => {
        const id = await add();
        const before = await read(id);
        await expect(save(id, { title: 'Other', ...change })).rejects.toMatchObject(
          said(message, field),
        );
        expect(await read(id)).toEqual(before);
        expect(await history(id)).toEqual(['Reported']);
      }),
    );

    it('is not written over what somebody else saved meanwhile', () =>
      test(async ({ add, save, read, history, casey }) => {
        const id = await add();
        const opened = (await read(id)).updatedAt.toISOString();
        await save(id, { title: 'Casey was here', vendor: 'Keyline', status: 'ASSIGNED' }, casey);
        const told = await history(id);
        await expect(save(id, { title: 'Mine', updatedAt: opened })).rejects.toMatchObject(
          said(
            'This repair changed since you opened it. Your changes are still here. Open the latest version in another tab to compare before reloading.',
          ),
        );
        expect(await read(id)).toMatchObject({ title: 'Casey was here' });
        expect(await history(id)).toEqual(told);
      }));

    it('is saved together with its activity, or not at all', () =>
      test(async ({ client, organizationId, add, save, read, history, who }) => {
        const id = await add();
        const nobody = who({ id: 'nobody', name: 'Nobody', role: 'MANAGER' });
        const before = await read(id);
        await expect(save(id, { title: 'Other', vendor: 'Keyline' }, nobody)).rejects.toThrow();
        expect(await read(id)).toEqual(before);
        expect(await history(id)).toEqual(['Reported']);
        expect(await client.vendor.count({ where: { organizationId } })).toBe(0);
      }));

    it('is for whoever does repairs, at their own company', () =>
      test(async ({ client, add, save, read, robin, dana, who }) => {
        const id = await add();
        await save(id, { title: 'Robin was here' }, robin);
        expect(await read(id)).toMatchObject({ title: 'Robin was here' });
        const leasing = { ...robin, areas: ['LEASING' as const, 'MONEY' as const] };
        for (const by of [leasing, dana.session])
          await expect(save(id, { title: 'Mine' }, by)).rejects.toMatchObject(said(NOT_YOURS));
        const theirs = await office(client);
        await expect(save(id, { title: 'Mine' }, theirs.jordan)).rejects.toMatchObject(said(GONE));
        expect(await getMaintenanceEditor(theirs.organizationId, id, client)).toBeNull();
        expect(await read(id)).toMatchObject({ title: 'Robin was here' });
        const owner = who({ ...theirs, id: robin.subjectId, name: 'Olive', role: 'OWNER' });
        await save(id, { title: 'Olive was here' }, owner);
        expect(await read(id)).toMatchObject({ title: 'Olive was here' });
      }));
  });

  describe('how far it is', () => {
    it('is done on the day that was entered, or now', () =>
      test(async ({ add, save, read, history, jordan }) => {
        const id = await add();
        await save(id, { status: 'DONE' });
        expect(await read(id)).toMatchObject({ status: 'DONE', completedAt: later });
        // The day it says already keeps its time.
        const evening = new Date('2026-12-28T21:00:00.000Z');
        await save(id, { finishedOn: '2026-12-28', title: 'Drip' }, jordan, evening);
        expect(await read(id)).toMatchObject({ title: 'Drip', completedAt: later });
        await save(id, { finishedOn: '2026-12-22' });
        expect(await read(id)).toMatchObject({ completedAt: noon('2026-12-22') });
        await save(id, {});
        expect(await read(id)).toMatchObject({ completedAt: noon('2026-12-22') });
        expect(await history(id)).toEqual([
          ...['Reported', 'New → Done', 'Details updated', 'Details updated'],
        ]);
      }));

    it('is not done any more once it is taken up again', () =>
      test(async ({ add, save, read }) => {
        const id = await add();
        await save(id, { status: 'DONE', finishedOn: '2026-12-22' });
        await save(id, { status: 'IN_PROGRESS' });
        expect(await read(id)).toMatchObject({ status: 'IN_PROGRESS', completedAt: null });
        // The next time is another day.
        await save(id, { status: 'DONE' });
        expect(await read(id)).toMatchObject({ completedAt: later });
        await save(id, { status: 'CANCELLED', finishedOn: '2026-12-22' });
        expect(await read(id)).toMatchObject({ status: 'CANCELLED', completedAt: null });
      }));

    it('says when somebody comes, until it is new again', () =>
      test(async ({ add, save, read, history }) => {
        const id = await add({ vendor: 'Keyline' });
        // A visit that has been is written down as well, and a year ahead is as far as it goes.
        for (const day of ['2026-11-02', '2027-12-29', '2027-01-05']) {
          await save(id, { bookedFor: day });
          expect(await read(id)).toMatchObject({ bookedFor: d(day), status: 'ASSIGNED' });
        }
        await save(id, { status: 'IN_PROGRESS', bookedFor: '2027-01-05' });
        await save(id, { status: 'CANCELLED', bookedFor: '' });
        expect(await read(id)).toMatchObject({ bookedFor: d('2027-01-05') });
        await save(id, { status: 'DONE', bookedFor: '' });
        expect(await read(id)).toMatchObject({ bookedFor: d('2027-01-05') });
        await save(id, { status: 'IN_PROGRESS', bookedFor: '' });
        expect(await read(id)).toMatchObject({ bookedFor: null });
        await save(id, { bookedFor: '2027-01-08' });
        await save(id, { bookedFor: '' });
        await save(id, { bookedFor: '2027-01-08' });
        await save(id, { status: 'NEW', bookedFor: '2027-01-08' });
        expect(await read(id)).toMatchObject({ bookedFor: null, vendorName: 'Keyline' });
        expect((await history(id)).slice(3)).toEqual([
          ...['Booked for Nov 2, 2026', 'Booked for Dec 29, 2027', 'Booked for Jan 5, 2027'],
          ...['Assigned → In progress', 'In progress → Cancelled', 'Cancelled → Done'],
          ...['Done → In progress', 'Booked for Jan 8, 2027', 'Details updated'],
          ...['Booked for Jan 8, 2027', 'In progress → New'],
        ]);
      }));

    it('keeps a day that nobody could enter now', () =>
      test(async ({ client, add, save, read }) => {
        const id = await add();
        const bookedFor = d('2029-01-05');
        await client.maintenanceRequest.update({
          where: { id },
          data: { status: 'ASSIGNED', bookedFor },
        });
        await save(id, { title: 'Drip' });
        await save(id, { title: 'Drips', bookedFor: '2029-01-05' });
        expect(await read(id)).toMatchObject({ title: 'Drips', bookedFor });
      }));
  });

  describe('who does it', () => {
    it('is somebody from the list, however the name was typed, or somebody new', () =>
      test(async ({ client, organizationId, add, save, read }) => {
        const known = await client.vendor.create({ data: { organizationId, name: 'Al_s 100%' } });
        const id = await add();
        for (const [typed, name] of [
          ['al_s 100%', 'Al_s 100%'],
          ['Alis 100 percent', 'Alis 100 percent'],
          ['%', '%'],
          ['  AL_S   100% ', 'Al_s 100%'],
        ]) {
          await save(id, { vendor: typed });
          expect(await read(id)).toMatchObject({ vendorName: name });
        }
        expect(await read(id)).toMatchObject({ vendorId: known.id, status: 'NEW' });
        const vendors = await client.vendor.findMany({ where: { organizationId } });
        expect(vendors.map(({ name }) => name).sort()).toEqual([
          ...['%', 'Al_s 100%', 'Alis 100 percent'],
        ]);
      }));

    it('is never another landlord’s vendor', () =>
      test(async ({ client, organizationId, add, save, read }) => {
        const theirs = await office(client);
        const id = await theirs.add({ vendor: 'Keyline' });
        const mine = await add();
        await save(mine, { vendor: 'Keyline' });
        const [one, two] = [await theirs.read(id), await read(mine)];
        expect(one.vendorId).not.toBe(two.vendorId);
        expect(await client.vendor.findMany({ where: { organizationId } })).toMatchObject([
          { id: two.vendorId, name: 'Keyline' },
        ]);
      }));

    it('can be taken off again', () =>
      test(async ({ client, organizationId, add, save, read, history }) => {
        const id = await add({ vendor: 'Keyline' });
        await save(id, { vendor: ' ', status: 'NEW' });
        expect(await read(id)).toMatchObject({ vendorId: null, vendorName: null, status: 'NEW' });
        expect((await history(id)).slice(3)).toEqual([
          'Vendor removed · Keyline',
          'Assigned → New',
        ]);
        // They stay on the list.
        expect(await client.vendor.count({ where: { organizationId } })).toBe(1);
      }));
  });

  describe('where it is', () => {
    const at = (home: { unitId: string } | { propertyId: string }) =>
      'unitId' in home ? `unit:${home.unitId}` : `property:${home.propertyId}`;

    it('can be any home or building, and the office’s photos go along', () =>
      test(async ({ client, add, save, read, history, photograph, ...h }) => {
        const { dana, maple, elm, house, empty } = h;
        const id = await add();
        const ours = await photograph(id, { unitId: empty });
        const theirs = await photograph(id, { leaseId: dana.id });
        const beside = await h.photo('Lobby');
        const another = await photograph(await add(), { unitId: empty });
        const hangs = async (documentId: string) => {
          const { unitId, propertyId, leaseId } = await client.document.findUniqueOrThrow({
            where: { id: documentId },
          });
          return { unitId, propertyId, leaseId };
        };
        const nowhere = { unitId: null, propertyId: null, leaseId: null };
        expect(await save(id, { place: at({ propertyId: maple }) })).toEqual({
          propertyIds: [maple],
        });
        expect(await hangs(ours)).toEqual({ ...nowhere, propertyId: maple });
        expect(await save(id, { place: at({ unitId: house }) })).toEqual({
          propertyIds: [maple, elm],
        });
        expect(await read(id)).toMatchObject({ propertyId: elm, unitId: house });
        expect(await hangs(ours)).toEqual({ ...nowhere, unitId: house });
        expect(await hangs(theirs)).toEqual({ ...nowhere, leaseId: dana.id });
        for (const one of [beside, another])
          expect(await hangs(one)).toEqual({ ...nowhere, unitId: empty });
        await save(id, { place: at({ unitId: dana.unitId }) });
        expect(await history(id)).toEqual([
          'Reported',
          'Unit 101 → Whole building',
          'Maple Court · Whole building → 18 Elm Street',
          '18 Elm Street → Maple Court · Unit 102',
        ]);
      }));

    it('is nowhere that is put away or another landlord’s, and no house as a whole', () =>
      test(async ({ client, add, save, read, elm, maple, empty, dana, home }) => {
        const [theirs, old] = [await office(client), await home()];
        await client.unit.update({ where: { id: old }, data: { status: 'ARCHIVED' } });
        const id = await add();
        for (const place of [
          at({ unitId: old }),
          at({ propertyId: elm }),
          at({ unitId: theirs.empty }),
          at({ propertyId: theirs.maple }),
        ])
          await expect(save(id, { place })).rejects.toMatchObject(
            said('Choose where it is.', 'place'),
          );
        // It stays where it was, also once that is put away.
        await client.unit.update({ where: { id: empty }, data: { status: 'ARCHIVED' } });
        await save(id, { place: at({ unitId: empty }), title: 'Drip' });
        expect(await read(id)).toMatchObject({ unitId: empty, title: 'Drip' });
        await client.property.update({ where: { id: maple }, data: { archivedAt: now } });
        for (const place of [at({ propertyId: maple }), at({ unitId: dana.unitId })])
          await expect(save(id, { place })).rejects.toMatchObject(
            said('Choose where it is.', 'place'),
          );
      }));

    it('is offered with everybody who lives there', () =>
      test(async ({ client, organizationId, maple, elm, house, empty, dana, sam, home }) => {
        await client.unit.update({ where: { id: await home() }, data: { status: 'ARCHIVED' } });
        await client.unit.update({ where: { id: sam.unitId }, data: { number: '9' } });
        const person = (one: typeof dana, name: string) => ({ id: one.tenantId, name });
        expect(await loadRepairPlaces(organizationId, client)).toEqual([
          {
            ...{ id: elm, name: '18 Elm Street', whole: false },
            homes: [{ id: house, name: '18 Elm Street', tenants: [] }],
          },
          {
            ...{ id: maple, name: 'Maple Court', whole: true },
            homes: [
              { id: sam.unitId, name: 'Maple Court · Unit 9', tenants: [person(sam, 'Sam')] },
              { id: empty, name: 'Maple Court · Unit 101', tenants: [] },
              { id: dana.unitId, name: 'Maple Court · Unit 102', tenants: [person(dana, 'Dana')] },
            ],
          },
        ]);
        await client.property.update({ where: { id: maple }, data: { archivedAt: now } });
        expect(await loadRepairPlaces(organizationId, client)).toMatchObject([{ id: elm }]);
      }));
  });

  describe('what a building’s page says of them', () => {
    it('names the most urgent one, and where it is', () =>
      test(async ({ client, organizationId, add, maple, elm, house, empty, save }) => {
        const { getOverviewSignals } = propertiesDb(organizationId, client);
        const first = async (propertyId: string, unitId?: string) =>
          (await getOverviewSignals(propertyId, unitId)).repairs;
        expect(await first(maple)).toEqual({ open: 0, urgent: 0, first: null });
        await add({ title: 'Leak', priority: 'HIGH' });
        const roof = await add({
          ...{ title: 'Roof', at: { propertyId: maple }, priority: 'URGENT' },
        });
        await add({ title: 'Porch', at: { unitId: house } });
        expect(await first(maple)).toEqual({
          ...{ open: 2, urgent: 1 },
          first: { title: 'Roof', place: 'Whole building', priority: 'URGENT' },
        });
        // A home's own page is about that home.
        expect(await first(maple, empty)).toMatchObject({
          ...{ open: 1, first: { title: 'Leak', place: 'Unit 101' } },
        });
        expect(await first(elm)).toMatchObject({ first: { title: 'Porch', place: null } });
        await save(roof, { status: 'DONE' });
        expect(await first(maple)).toMatchObject({ open: 1, first: { title: 'Leak' } });
      }));
  });

  describe('who told of it', () => {
    it('can be anybody in the building, also where it isn’t their home', () =>
      test(async ({ client, add, save, read, dana, sam, house, maple, lease }) => {
        const id = await add();
        for (const { tenantId } of [dana, sam]) {
          await save(id, { tenantId });
          expect(await read(id)).toMatchObject({ tenantId });
        }
        const refusal = said('Choose a tenant who lives there.', 'tenantId');
        const [elsewhere, gone, theirs] = [
          await lease({ unitId: house }),
          await lease({ status: 'ENDED' }),
          await office(client),
        ];
        for (const { tenantId } of [elsewhere, gone, theirs.dana])
          await expect(save(id, { tenantId })).rejects.toMatchObject(refusal);
        // Sam has nothing to do with the house.
        const place = `unit:${house}`;
        await expect(save(id, { place })).rejects.toMatchObject(refusal);
        await save(id, { place, tenantId: elsewhere.tenantId });
        expect(await read(id)).toMatchObject({ tenantId: elsewhere.tenantId });
        await save(id, { place: `property:${maple}`, tenantId: '' });
        expect(await read(id)).toMatchObject({ tenantId: null });
      }));

    it('stays whoever it was after they moved out', () =>
      test(async ({ client, add, save, read, dana, maple }) => {
        const id = await add({ tenantId: dana.tenantId, at: { unitId: dana.unitId } });
        await client.lease.update({ where: { id: dana.id }, data: { status: 'ENDED' } });
        await save(id, { tenantId: dana.tenantId, title: 'Drip', place: `property:${maple}` });
        expect(await read(id)).toMatchObject({ tenantId: dana.tenantId, title: 'Drip' });
      }));

    it('is what a tenant says who sent it, and when', () =>
      test(async ({ client, sent, save, read, editor, sam, house, elm, dana }) => {
        const id = await sent();
        const before = await read(id);
        expect(await editor(id)).toMatchObject({ entered: false, hears: 'Dana' });
        await save(id, { tenantId: sam.tenantId, reportedOn: '2026-12-01', title: 'Heater' });
        expect(await read(id)).toMatchObject({
          ...{ title: 'Heater', tenantId: dana.tenantId, createdAt: before.createdAt },
        });
        // The office can still say that it is somewhere else, and Dana isn't told of that any more.
        await save(id, { place: `unit:${house}` });
        expect(await read(id)).toMatchObject({ propertyId: elm, tenantId: dana.tenantId });
        expect(await editor(id)).toMatchObject({ reporter: { name: 'Dana' }, hears: null });
        await client.lease.update({ where: { id: dana.id }, data: { status: 'ENDED' } });
        await save(id, { title: 'Boiler' });
      }));

    it('can be put right again on an old one that doesn’t say who entered it', () =>
      test(async ({ client, organizationId, maple, empty, save, read, history, editor, ...h }) => {
        const { dana, sam } = h;
        const { id } = await client.maintenanceRequest.create({
          data: {
            ...{ organizationId, propertyId: maple, unitId: empty, title: 'Gutter' },
            createdAt: noon('2026-11-01'),
          },
        });
        await save(id, { title: 'Gutters' });
        expect(await history(id)).toEqual(['Details updated']);
        await save(id, { tenantId: dana.tenantId, reportedOn: '2026-10-30' });
        const [first] = (await editor(id)).events.toReversed();
        expect(first).toMatchObject({
          ...{ kind: 'CREATED', createdAt: noon('2026-11-01').toISOString() },
        });
        // Their id is nothing for the browser.
        expect(first.actor).toEqual({ name: 'Jordan', role: 'MANAGER' });
        await save(id, { tenantId: sam.tenantId });
        await save(id, { tenantId: '' });
        await save(id, { tenantId: dana.tenantId });
        expect(await read(id)).toMatchObject({ tenantId: dana.tenantId });
        expect((await history(id)).filter((what) => what === 'Reported')).toHaveLength(1);
      }));

    it('sees what they told of, and no more of the building', () =>
      test(async ({ client, add, save, sent, photograph, storage, ...h }) => {
        const { dana, sam, maple, empty, house } = h;
        const seen = async ({ session }: typeof dana) =>
          ((await loadTenantRepairs(session, client))?.repairs ?? []).map(({ title }) => title);
        const roof = await add({
          ...{ title: 'Roof', at: { propertyId: maple }, tenantId: sam.tenantId },
        });
        const photo = await photograph(roof, { propertyId: maple });
        await add({ title: 'Boiler', at: { propertyId: maple } });
        await add({ title: 'Window', at: { unitId: empty }, tenantId: dana.tenantId });
        await add({ title: 'Door', at: { unitId: dana.unitId } });
        const heat = await sent();
        expect((await seen(dana)).sort()).toEqual(['Door', 'No heat', 'Window']);
        expect(await seen(sam)).toEqual(['Roof']);
        const look = ({ session }: typeof dana) =>
          readTenantUnitPhoto(session, photo, storage, client);
        expect((await look(sam)).document.id).toBe(photo);
        await expect(look(dana)).rejects.toMatchObject({ status: 403 });
        // It was another house after all.
        await save(heat, { place: `unit:${house}` });
        expect((await seen(dana)).sort()).toEqual(['Door', 'Window']);
        // What somebody else shows of their own home is not for whoever told of it.
        const drain = await add({
          ...{ title: 'Drain', at: { unitId: sam.unitId }, tenantId: dana.tenantId },
        });
        const theirs = await photograph(drain, { leaseId: sam.id });
        await expect(
          readTenantUnitPhoto(dana.session, theirs, storage, client),
        ).rejects.toMatchObject({ status: 404 });
      }));

    it('hears no more of a home they left, only of the building they still live in', () =>
      test(async ({ client, organizationId, add, editor, dana, sam, maple, empty, lease }) => {
        const told = async (title: string, unitId: string | null, { tenantId }: typeof dana) =>
          add({ title, tenantId, at: unitId ? { unitId } : { propertyId: maple } });
        const hears = async (id: string) => (await editor(id)).hears;
        const seen = async ({ session }: typeof dana) =>
          ((await loadTenantRepairs(session, client))?.repairs ?? [])
            .map(({ title }) => title)
            .sort();
        const sink = await told('Sink', dana.unitId, dana);
        const others = [await told('Window', sam.unitId, dana), await told('Roof', null, dana)];
        const heater = await told('Heater', dana.unitId, sam);
        for (const id of [sink, ...others]) expect(await hears(id)).toBe('Dana');
        expect(await hears(heater)).toBe('Sam');
        // Dana moves next door, and Sam was on that lease for a while before the one of today.
        await client.lease.update({ where: { id: dana.id }, data: { status: 'ENDED' } });
        await lease({ tenantId: dana.tenantId, unitId: empty });
        await client.formerTenant.create({
          data: { organizationId, leaseId: dana.id, tenantId: sam.tenantId, leftOn: now },
        });
        for (const id of [sink, heater]) expect(await hears(id)).toBeNull();
        for (const id of others) expect(await hears(id)).toBe('Dana');
        expect(await seen(dana)).toEqual(['Roof', 'Window']);
        expect(await seen(sam)).toEqual(['Window']);
      }));
  });

  describe('what was written on it', () => {
    it('can be put right by whoever wrote it, and by whoever runs the company', () =>
      test(async ({ client, add, comment, casey, jordan, robin, editor }) => {
        const id = await add();
        const [mine, robins] = [
          await comment(id, 'Call Al'),
          await comment(id, 'Called Al', robin),
        ];
        const read = (one: string) =>
          client.maintenanceEvent.findUniqueOrThrow({ where: { id: one } });
        await changeComment(jordan, mine, ' Call Bo ', { client, now: later });
        await changeComment(casey, robins, 'Called Bo', { client, now: later });
        expect(await read(mine)).toMatchObject({ body: 'Call Bo', editedAt: later });
        expect(await read(robins)).toMatchObject({ body: 'Called Bo', actorId: robin.subjectId });
        await changeComment(robin, robins, 'Called Bo twice', { client, now: later });
        await expect(changeComment(robin, mine, 'x', { client })).rejects.toMatchObject(
          said('Only whoever wrote it can change this comment.'),
        );
        await expect(deleteComment(robin, mine, client)).rejects.toMatchObject(
          said('Only whoever wrote it can change this comment.'),
        );
        const offered = async (by: AuthSession) =>
          (await editor(id, by)).events
            .filter(({ correctable }) => correctable)
            .map(({ body }) => body)
            .sort();
        expect(await offered(robin)).toEqual(['Called Bo twice']);
        expect(await offered(jordan)).toEqual(['Call Bo', 'Called Bo twice']);
        await deleteComment(casey, mine, client);
        expect(await offered(jordan)).toEqual(['Called Bo twice']);
      }));

    it('says so only when it says something else', () =>
      test(async ({ client, add, comment, jordan }) => {
        const mine = await comment(await add(), 'Call Al');
        const read = () => client.maintenanceEvent.findUniqueOrThrow({ where: { id: mine } });
        await changeComment(jordan, mine, 'Call Al ', { client, now: later });
        expect((await read()).editedAt).toBeNull();
        for (const [typed, refusal] of [
          [' ', 'Enter a comment.'],
          ['x'.repeat(2001), 'Use up to 2,000 characters.'],
        ])
          await expect(changeComment(jordan, mine, typed, { client })).rejects.toMatchObject(
            said(refusal, 'comment'),
          );
        expect((await read()).body).toBe('Call Al');
      }));

    it('stays as a tenant wrote it, and is nobody else’s', () =>
      test(async ({ client, add, comment, jordan, robin, dana }) => {
        const id = await add({ tenantId: dana.tenantId });
        const hers = await comment(id, 'It drips', dana.session);
        const mine = await comment(id, 'On our way');
        const { id: nobodys } = await client.maintenanceEvent.create({
          data: {
            ...{ organizationId: jordan.organizationId, maintenanceRequestId: id },
            ...{ kind: 'COMMENT', body: 'From before' },
          },
        });
        const first = await client.maintenanceEvent.findFirstOrThrow({
          where: { maintenanceRequestId: id, kind: 'CREATED' },
        });
        const theirs = await office(client);
        const money = { ...robin, areas: ['MONEY' as const] };
        for (const [by, one, message] of [
          [jordan, hers, 'Only whoever wrote it can change this comment.'],
          [jordan, nobodys, 'Only whoever wrote it can change this comment.'],
          [jordan, first.id, 'This comment was deleted.'],
          [jordan, 'gone', 'This comment was deleted.'],
          [theirs.jordan, mine, 'This comment was deleted.'],
          [money, mine, NOT_YOURS],
          [dana.session, hers, NOT_YOURS],
        ] as const) {
          await expect(changeComment(by, one, 'x', { client })).rejects.toMatchObject(
            said(message),
          );
          await expect(deleteComment(by, one, client)).rejects.toMatchObject(said(message));
        }
        expect(
          (
            await client.maintenanceEvent.findMany({
              where: { maintenanceRequestId: id, kind: 'COMMENT' },
            })
          )
            .map(({ body }) => body)
            .sort(),
        ).toEqual(['From before', 'It drips', 'On our way']);
      }));
  });

  describe('one that was entered by mistake', () => {
    it('is deleted with its photos and comments, and what it cost stays', () =>
      test(async ({ client, organizationId, add, comment, photograph, storage, ...h }) => {
        const { jordan, maple, empty, sent, dana } = h;
        const id = await add({ tenantId: dana.tenantId, vendor: 'Keyline' });
        const [one, two] = [
          await photograph(id, { unitId: empty }),
          await photograph(id, { propertyId: maple }),
        ];
        // One whose file is gone from the lists already.
        await storage.put('old-photo', Buffer.from('photo'));
        await client.maintenancePhoto.create({
          data: {
            ...{ organizationId, maintenanceRequestId: id, storageKey: 'old-photo' },
            ...{ sizeBytes: 5, mimeType: 'image/jpeg' },
          },
        });
        expect((await h.editor(id)).photos).toHaveLength(2);
        await comment(id, 'Wrong building');
        await client.expense.create({
          data: {
            ...{ organizationId, propertyId: maple, category: 'REPAIRS', amount: '80' },
            ...{ occurredOn: d('2026-12-20'), description: 'Leak' },
          },
        });
        const [kept, beside] = [await sent(), await h.photo('Lobby')];
        const removal = { kept: null, gone: ['2 photos', '1 comment'] };
        expect(await loadRepairRemoval(jordan, id, client)).toEqual(removal);
        const options = { client, remove: storage.delete };
        // Something was added since the question.
        expect(await deleteRepair(jordan, id, ['1 photo', '1 comment'], options)).toEqual({
          removal,
        });
        expect(storage.keys()).toHaveLength(4);
        expect(await deleteRepair(jordan, id, removal.gone, options)).toEqual({ deleted: true });
        const mine = { where: { organizationId } };
        expect(await client.maintenanceRequest.findMany(mine)).toMatchObject([{ id: kept }]);
        expect(await client.document.findMany(mine)).toMatchObject([{ id: beside }]);
        expect(await client.maintenancePhoto.count(mine)).toBe(0);
        expect(await client.document.count({ where: { id: { in: [one, two] } } })).toBe(0);
        expect(storage.keys()).toHaveLength(1);
        expect(await client.expense.count(mine)).toBe(1);
        expect(await client.vendor.count(mine)).toBe(1);
        expect(await loadRepairRemoval(jordan, id, client)).toBeNull();
        expect(await deleteRepair(jordan, id, [], options)).toBeNull();
      }));

    it('stays once a tenant has sent, written or shown something', () =>
      test(async ({ client, add, sent, comment, photograph, jordan, dana, read, storage }) => {
        const entered = () => add({ tenantId: dana.tenantId, at: { unitId: dana.unitId } });
        const [written, shown] = [await entered(), await entered()];
        await comment(written, 'I will be there', dana.session);
        await photograph(shown, { leaseId: dana.id });
        for (const [id, kept, gone] of [
          [await sent(), 'Dana reported it', []],
          [written, 'Dana wrote on it', ['1 comment']],
          [shown, 'Dana added a photo', ['1 photo']],
        ] as const) {
          const removal = { kept, gone };
          expect(await loadRepairRemoval(jordan, id, client)).toEqual(removal);
          expect(await deleteRepair(jordan, id, gone, { client, remove: storage.delete })).toEqual({
            removal,
          });
          expect(await read(id)).toMatchObject({ id });
        }
        expect(storage.keys()).toHaveLength(1);
      }));

    it('is for whoever does repairs, at their own company', () =>
      test(async ({ client, add, robin, dana, read }) => {
        const id = await add();
        const theirs = await office(client);
        expect(await loadRepairRemoval(theirs.jordan, id, client)).toBeNull();
        expect(await deleteRepair(theirs.jordan, id, [], { client })).toBeNull();
        for (const by of [{ ...robin, areas: ['LEASING' as const] }, dana.session]) {
          await expect(loadRepairRemoval(by, id, client)).rejects.toMatchObject(said(NOT_YOURS));
          await expect(deleteRepair(by, id, [], { client })).rejects.toMatchObject(said(NOT_YOURS));
        }
        expect(await read(id)).toMatchObject({ id });
        expect(await deleteRepair(robin, id, [], { client })).toEqual({ deleted: true });
      }));

    it('waits for what somebody is just adding to it, and then asks again', async () => {
      const h = await office(prisma);
      const { organizationId, dana } = h;
      try {
        const id = await h.add({ tenantId: dana.tenantId });
        const answer = await whileOpen(
          prisma,
          (tx) =>
            tx.maintenanceEvent.create({
              data: {
                ...{ organizationId, maintenanceRequestId: id, kind: 'COMMENT', body: 'Wait' },
                actorId: dana.session.subjectId,
              },
            }),
          () => deleteRepair(h.jordan, id, [], { client: other }),
        );
        expect(answer).toEqual({
          removal: { kept: 'Dana wrote on it', gone: ['1 comment'] },
        });
        expect(await h.read(id)).toMatchObject({ id });
      } finally {
        await prisma.organization.delete({ where: { id: organizationId } });
      }
    });
  });
});
