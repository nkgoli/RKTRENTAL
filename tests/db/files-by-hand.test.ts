import type { Prisma, PrismaClient } from '@prisma/client';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';

/** What the app finds as its database and its files. */
const app = vi.hoisted(() => ({ client: null as unknown, storage: null as unknown }));
vi.mock('@/lib/db/client', () => ({
  get db() {
    return app.client;
  },
}));
vi.mock('@/lib/storage/config', () => ({ getStorage: () => app.storage }));

import { leaseAgreements } from '@/components/lease-signing/LeaseAgreementList';
import { connect } from '@/lib/db/connect';
import {
  getLeaseSignStatus,
  readSigningAgreement,
  sendLeaseForSignature,
} from '@/lib/esign/service';
import { activateLease } from '@/lib/leases/service';
import { changeDocument, planChange, type FileChange } from '@/lib/storage/change';
import { placesFor } from '@/lib/storage/places';
import { createPrismaFileService } from '@/lib/storage/service';
import type { FileActor, FileTarget } from '@/lib/storage/types';
import { loadTenantHome, loadTenantLease } from '@/lib/tenant-portal';
import { createDraft, createHome } from './home';
import { d } from './landlord';
import { listingLandlord, memory, type ListingLandlord } from './listing-landlord';
import { rolledBack } from './rolled-back';
import { signing } from './signing';

const now = new Date('2026-12-24T15:00:00.000Z');
const PDF = 'application/pdf';

/** Changes files for one landlord, as a manager unless somebody else does. */
async function office(client: PrismaClient, landlord: ListingLandlord) {
  const { organizationId, jordan, property } = landlord;
  const files = await createPrismaFileService();
  const manager: FileActor = { organizationId, subjectId: jordan.id, role: 'MANAGER' };
  const helper = (...areas: NonNullable<FileActor['areas']>): FileActor => ({
    ...{ organizationId, subjectId: 'robin', role: 'HELPER', areas },
  });
  const asTenant = (tenantId: string): FileActor => ({
    ...{ organizationId, subjectId: tenantId, role: 'TENANT', tenantId },
  });
  const read = (id: string) => client.document.findUniqueOrThrow({ where: { id } });
  return {
    ...landlord,
    ...{ client, files, manager, helper, asTenant, read },
    building: { kind: 'property', id: property.id } satisfies FileTarget as FileTarget,
    change: (id: string, change: FileChange, who = manager) => files.change(who, id, change),
    paper: (name: string, data: Partial<Prisma.DocumentUncheckedCreateInput> = {}) =>
      landlord.photo(name, { kind: 'OTHER', mimeType: PDF, ...data }),
    /** What stands at a home, in the order it is shown. */
    photosAt: async (unitId: string) =>
      (
        await client.document.findMany({
          where: { unitId, kind: 'PHOTO' },
          orderBy: { sortOrder: { sort: 'asc', nulls: 'last' } },
        })
      ).map(({ name, isCover }) => (isCover ? `${name} (cover)` : name)),
    /** A repair at the home, with a photo of it. */
    repairPhoto: async (name = 'Sink.jpg') => {
      const documentId = await landlord.photo(name);
      const { storageKey, sizeBytes, mimeType } = await read(documentId);
      const repair = await client.maintenanceRequest.create({
        data: {
          ...{ organizationId, propertyId: property.id, unitId: landlord.unitId },
          ...{ title: 'Dripping sink', status: 'NEW' },
        },
      });
      await client.maintenancePhoto.create({
        data: {
          ...{ organizationId, maintenanceRequestId: repair.id, documentId },
          ...{ storageKey, sizeBytes, mimeType },
        },
      });
      return documentId;
    },
  };
}
type Office = Awaited<ReturnType<typeof office>>;
type FromPlace = { unitId: string | null; propertyId: string | null };

/** Changes files for somebody who is slower: something happens after they looked at one. */
async function slower(client: PrismaClient, meanwhile: () => Promise<unknown>) {
  const waiting = new Proxy(client, {
    get: (target, key) =>
      key === '$transaction'
        ? async (work: never) => {
            await meanwhile();
            return target.$transaction(work);
          }
        : Reflect.get(target, key),
  });
  Object.assign(app, { client: waiting });
  const files = await createPrismaFileService();
  Object.assign(app, { client });
  return files;
}

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('a file by hand (PostgreSQL)', () => {
  const [prisma, other] = [connect(), connect()];
  afterAll(() => Promise.all([prisma.$disconnect(), other.$disconnect()]));
  afterEach(() => vi.unstubAllEnvs());

  const test = (run: (at: Office) => Promise<void>) =>
    rolledBack(prisma, async (client) => {
      const landlord = await listingLandlord(client, now);
      Object.assign(app, { client, storage: landlord.storage });
      await run(await office(client, landlord));
    });

  it('gets another name, another type and another place', () =>
    test(async (at) => {
      const { change, files, read, asTenant, unitId, building } = at;
      const lease = await at.lease();
      const onLease = { kind: 'lease', id: lease.id } as const;
      const seen = async () =>
        (await files.list(asTenant(lease.tenantId), onLease)).map(({ name }) => name);
      const keys = await at.paper('Keys.pdf');
      expect(await seen()).toEqual([]);

      await change(keys, { target: onLease });
      expect(await read(keys)).toMatchObject({ leaseId: lease.id, unitId: null, propertyId: null });
      expect(await seen()).toEqual(['Keys.pdf']);
      // Who a tenant is, only the office sees.
      expect(await change(keys, { kind: 'ID', name: ' Führerschein ' })).toMatchObject({
        ...{ kind: 'ID', name: 'Führerschein.pdf', sizeBytes: 1000 },
      });
      expect(await seen()).toEqual([]);

      await change(keys, { target: building, kind: 'NOTICE' });
      expect(await read(keys)).toMatchObject({
        ...{ leaseId: null, unitId: null, propertyId: building.id },
        ...{ kind: 'NOTICE', name: 'Führerschein.pdf', sortOrder: null },
      });
      await change(keys, { target: { kind: 'unit', id: unitId } });
      expect(await read(keys)).toMatchObject({ leaseId: null, unitId, propertyId: null });
      // Nothing new is nothing to do, and no reason to refuse it either.
      expect(await change(keys, { name: 'Führerschein.pdf', kind: 'NOTICE' })).toMatchObject({
        name: 'Führerschein.pdf',
      });
    }));

  it('stays as it is where the change can’t be', () =>
    test(async (at) => {
      const { change, client, read, unitId, organizationId } = at;
      const keys = await at.paper('Keys.pdf');
      const theirs = await listingLandlord(client, now, 'Other Homes');
      const before = await read(keys);
      const refused = async (to: FileChange, message: string, field?: string, id = keys) =>
        expect(change(id, { name: 'New name', ...to })).rejects.toMatchObject({ message, field });
      await refused({ name: ' ' }, 'Enter a name.', 'name');
      await refused({ kind: 'PHOTO' }, 'Only a picture can be a photo.', 'kind');
      await refused({ kind: 'RECEIPT' }, 'Choose a type.', 'kind');
      await refused({ target: { kind: 'rule', id: 'x' } }, 'Choose where it belongs.', 'target');
      for (const [kind, id] of [
        ['unit', theirs.unitId],
        ['property', theirs.property.id],
        ['lease', (await theirs.lease()).id],
        ['unit', 'none'],
      ] as const)
        await refused({ target: { kind, id } }, 'Choose another place.', 'target');
      await refused({ leftOut: true }, 'Change its type instead.');
      expect(await read(keys)).toEqual(before);

      // A receipt is its cost's, and what others have is not here at all.
      const { id: expenseId } = await client.expense.create({
        data: {
          ...{ organizationId, propertyId: at.property.id, category: 'REPAIRS' },
          ...{ amount: '80', occurredOn: d('2026-12-01') },
        },
      });
      const receipt = await at.paper('Receipt.pdf', { unitId: null, expenseId, kind: 'RECEIPT' });
      await refused({}, 'This file can’t be changed here.', undefined, receipt);
      await refused({}, 'File not found', undefined, await theirs.photo('Door.jpg'));
      expect((await read(receipt)).name).toBe('Receipt.pdf');

      const { id: leaseId, tenantId } = await at.lease({ unitId });
      const shared = await at.paper('Shared.pdf', { unitId: null, leaseId });
      for (const who of [
        at.asTenant(tenantId),
        at.helper('REPAIRS', 'MONEY'),
        { ...at.manager, role: 'OWNER' } as FileActor,
      ])
        await expect(change(shared, { name: 'Mine' }, who)).rejects.toMatchObject({ status: 403 });
      expect((await read(shared)).name).toBe('Shared.pdf');
      await change(shared, { name: 'Ours' }, at.helper('LEASING'));
      expect((await read(shared)).name).toBe('Ours.pdf');
    }));

  it('is what it has become by then, for whoever is slower', () =>
    test(async (at) => {
      const { change, client, files, manager, read } = at;
      const door = await at.photo('Door.jpg');
      const late = await slower(client, () => change(door, { kind: 'OTHER' }));
      await expect(late.change(manager, door, { name: 'Gate' })).rejects.toMatchObject({
        ...{ message: 'This file has changed. Reload the page.', status: 409 },
      });
      expect(await read(door)).toMatchObject({ kind: 'OTHER', name: 'Door.jpg' });
      const later = await slower(client, () => files.delete(manager, door));
      await expect(later.change(manager, door, { name: 'Gate' })).rejects.toMatchObject({
        ...{ message: 'This file was deleted.', status: 404 },
      });
    }));

  it('is a helper’s to change where they work', () =>
    test(async (at) => {
      const { change, read, photosAt } = at;
      const other = await at.vacant();
      const [door, lease] = [await at.photo('Door.jpg'), await at.lease()];
      const robin = at.helper('REPAIRS');
      await change(door, { caption: 'Front door', target: { kind: 'unit', id: other } }, robin);
      expect([await photosAt(other), (await read(door)).caption]).toEqual([
        ['Door.jpg'],
        'Front door',
      ]);
      await expect(change(door, { kind: 'OTHER' }, robin)).rejects.toMatchObject({ status: 403 });
      const target = { kind: 'lease', id: lease.id } as const;
      await expect(change(door, { target }, robin)).rejects.toMatchObject({
        message: 'Choose another place.',
      });
      expect(await read(door)).toMatchObject({ kind: 'PHOTO', unitId: other });
    }));

  it('stands last among the photos it comes to, and is no longer in listings of its old home', () =>
    test(async (at) => {
      const { change, client, photo, photosAt, unitId, building, storage } = at;
      const next = await at.vacant();
      const door = await photo('Door.jpg', { isCover: true, sortOrder: 0 });
      const hall = await photo('Hall.jpg', { sortOrder: 1 });
      const yard = await photo('Yard.jpg', { unitId: next, sortOrder: 4, isCover: true });
      await photo('Gate.jpg', { unitId: next });
      await at.list({ photos: [door, hall] });
      const listed = async () =>
        (await client.listingPhoto.findMany({ where: { listing: { unitId } } })).map(
          ({ documentId }) => documentId,
        );
      const copies = () => storage.keys().filter((key) => key.includes('/listing/')).length;
      expect([await listed(), copies()]).toEqual([[door, hall], 4]);

      await change(door, { target: { kind: 'unit', id: next } });
      expect(await photosAt(next)).toEqual(['Yard.jpg (cover)', 'Door.jpg', 'Gate.jpg']);
      expect(await photosAt(unitId)).toEqual(['Hall.jpg']);
      // One that stays where it is keeps its place there.
      await change(yard, { name: 'Garden', caption: 'The garden' });
      expect(await photosAt(next)).toEqual(['Garden.jpg (cover)', 'Door.jpg', 'Gate.jpg']);
      expect([await listed(), copies()]).toEqual([[hall], 2]);
      // The building's own photos show this home as well.
      await change(hall, { target: building });
      expect([await listed(), copies()]).toEqual([[hall], 2]);
      await change(hall, { name: 'Hallway', caption: 'The hallway' });
      expect([await listed(), copies()]).toEqual([[hall], 2]);
      await change(hall, { kind: 'OTHER' });
      expect([await listed(), copies()]).toEqual([[], 0]);
      expect(await at.read(hall)).toMatchObject({ kind: 'OTHER', isCover: false, sortOrder: null });
      // The picture itself is where it was.
      expect(storage.keys()).toContain((await at.read(hall)).storageKey);
    }));

  it('comes to a home that has room for another photo', () =>
    test(async (at) => {
      const { change, photo, photosAt } = at;
      vi.stubEnv('PHOTO_LIMIT_PER_UNIT', '2');
      const next = await at.vacant();
      const door = await photo('Door.jpg');
      const plan = await at.paper('Plan.png', { unitId: next, mimeType: 'image/png' });
      await photo('Yard.jpg', { unitId: next });
      await photo('Gate.jpg', { unitId: next });
      const full =
        'Photo limit reached: this unit already has 2 of 2 photos allowed. ' +
        'Delete a photo before adding another (limit: 2).';
      const target = { kind: 'unit', id: next } as const;
      await expect(change(door, { target })).rejects.toMatchObject({ message: full });
      await expect(change(plan, { kind: 'PHOTO' })).rejects.toMatchObject({ message: full });
      expect((await at.read(door)).unitId).toBe(at.unitId);
      // What is no photo doesn't count, and what is there already changes all the same.
      await change(door, { target, kind: 'OTHER' });
      const [yard] = await at.client.document.findMany({
        where: { unitId: next, name: 'Yard.jpg' },
      });
      await change(yard.id, { name: 'Garden' });
      expect((await photosAt(next)).sort()).toEqual(['Garden.jpg', 'Gate.jpg']);
    }));

  it('shows a repair for as long as it is there', () =>
    test(async (at) => {
      const { change, client, files, read, storage, unitId } = at;
      const sink = await at.repairPhoto();
      const target = { kind: 'unit', id: await at.vacant() } as const;
      for (const to of [{ kind: 'OTHER' }, { target }] satisfies FileChange[])
        await expect(change(sink, to)).rejects.toMatchObject({
          message: 'This photo belongs to a repair.',
        });
      await change(sink, { caption: 'Under the sink', kind: 'PHOTO' }, at.helper('REPAIRS'));
      expect(await read(sink)).toMatchObject({ caption: 'Under the sink', unitId });
      const { storageKey } = await read(sink);
      expect(storage.keys()).toContain(storageKey);
      await files.delete(at.helper('REPAIRS'), sink);
      // Neither the photo, nor that there was one.
      expect(await client.document.count({ where: { id: sink } })).toBe(0);
      expect(await client.maintenancePhoto.count({ where: { storageKey } })).toBe(0);
      expect(storage.keys()).not.toContain(storageKey);
    }));

  it('is not among a tenant’s photos of the home when it shows a repair', () =>
    test(async (at) => {
      const { unitId, organizationId } = at;
      await at.photo('Door.jpg', { caption: 'Front door' });
      await at.repairPhoto();
      const days = { startDate: d('2026-09-01'), endDate: d('2027-08-31') };
      const { tenantId } = await at.lease({ unitId, ...days });
      const scope = { organizationId, tenantId, subjectId: 'x', role: 'TENANT' } as const;
      const view = await loadTenantLease(scope, { client: at.client, now });
      expect(view?.photos.map(({ name }) => name)).toEqual(['Door.jpg']);
    }));

  it('can be put wherever its form offers it', () =>
    test(async (at) => {
      const { client, manager, unitId, building } = at;
      const days = { startDate: d('2026-09-01'), endDate: d('2027-08-31') };
      const [alex, kim] = [await at.tenant('Alex Rivera'), await at.tenant('Kim Lee')];
      const lease = await at.lease({ ...days, tenantId: alex });
      const draft = await at.lease({ ...days, tenantId: kim, status: 'DRAFT' });
      const ended = await at.lease({ ...days, tenantId: kim, status: 'ENDED', unitId });
      const gone = await at.vacant({ status: 'ARCHIVED' });
      const old = await client.property.create({
        data: {
          ...{ organizationId: at.organizationId, name: 'Old Mill', archivedAt: now },
          ...{ type: 'MULTI_UNIT', street: '9 Mill Rd', city: 'Austin', state: 'TX' },
          ...{ postalCode: '78701', units: { create: { number: '1' } } },
        },
      });
      const shown = async (who = manager, from = { unitId, propertyId: null } as FromPlace) =>
        Object.fromEntries(
          (await placesFor(who, from, { client, now })).map(({ label, places }) => [
            label,
            places.map((place) => [place.label, place.value]),
          ]),
        );
      const homes = [
        ['Maple Court · Unit 101', `unit:${unitId}`],
        ['Maple Court · Unit 102', `unit:${lease.unitId}`],
        ['Maple Court · Unit 103', `unit:${draft.unitId}`],
      ];
      const inRange = 'Sep 2026 – Aug 2027';
      expect(await shown()).toEqual({
        Leases: [['Alex Rivera · Maple Court · Unit 102', `lease:${lease.id}`]],
        'Lease drafts': [[`Kim Lee · Maple Court · Unit 103 · ${inRange}`, `lease:${draft.id}`]],
        'Ended leases': [[`Kim Lee · Maple Court · Unit 101 · ${inRange}`, `lease:${ended.id}`]],
        Homes: homes,
        Properties: [['Maple Court', `property:${building.id}`]],
      });
      // Where it is now stands there, too.
      expect((await shown(manager, { unitId: gone, propertyId: null })).Homes).toEqual([
        ...homes,
        ['Maple Court · Unit 104', `unit:${gone}`],
      ]);
      expect((await shown(manager, { unitId: null, propertyId: old.id })).Properties).toEqual([
        ['Maple Court', `property:${building.id}`],
        ['Old Mill', `property:${old.id}`],
      ]);
      expect(Object.keys(await shown(at.helper('REPAIRS')))).toEqual(['Homes', 'Properties']);
      expect(Object.keys(await shown(at.helper('LEASING')))).toContain('Leases');
    }));

  /** A lease that has started, with two files that go out with it. */
  const sending = (
    run: (at: Awaited<ReturnType<typeof lease>> & { client: PrismaClient }) => Promise<void>,
  ) =>
    rolledBack(prisma, async (client) => {
      Object.assign(app, { client, storage: memory() });
      await run({ client, ...(await lease(client)) });
    });
  async function lease(client: PrismaClient) {
    const h = await createHome(client);
    const { organizationId } = h;
    const { leaseId } = await createDraft(client, h);
    await activateLease(organizationId, leaseId, client);
    const files = await createPrismaFileService();
    const manager = { organizationId, subjectId: 'jordan', role: 'MANAGER' } as const;
    const { session, sign } = signing(client, organizationId);
    const [tom, olive] = [await session(h.account, h.tenant.id), await session(h.owner)];
    const add = async (name: string) =>
      (
        await files.upload(manager, {
          ...{ target: { kind: 'lease', id: leaseId }, kind: 'ADDENDUM', fileName: name },
          ...{ mimeType: PDF, body: new TextEncoder().encode(`%PDF-1.7 ${name}`) },
        })
      ).id;
    /** Sends the lease, and says which files went with it. */
    const send = async () => {
      const { id } = await sendLeaseForSignature(organizationId, leaseId, client);
      const { snapshot } = await client.leaseAgreement.findUniqueOrThrow({ where: { id } });
      return (snapshot as { addendums: { name: string }[] }).addendums
        .map(({ name }) => name)
        .sort();
    };
    return {
      ...{ ...h, leaseId, files, manager, tom, olive, add, send, sign, session },
      ...{ pets: await add('Pets.pdf'), pool: await add('Pool.pdf') },
      change: (id: string, change: FileChange) => files.change(manager, id, change),
      status: async () => (await getLeaseSignStatus(organizationId, leaseId, client)).status,
      /** What the tenant finds on their lease and at home, and the owner with the agreement. */
      found: async () => {
        const lists = [
          await files.list(tom, { kind: 'lease', id: leaseId }),
          (await loadTenantHome(tom, now, client))!.files,
          (await leaseAgreements(olive, client)).flatMap(({ lease }) => lease.documents),
        ];
        return lists.map((list) => list.map(({ name }) => name).sort());
      },
    };
  }

  it('stays as it was sent, and out of the next version if it was the wrong one', () =>
    sending(async (at) => {
      const { change, files, manager, pool, send, status, found, leaseId, client } = at;
      await expect(change(pool, { leftOut: true })).rejects.toMatchObject({
        message: 'Change its type instead.',
      });
      expect(await send()).toEqual(['Pets.pdf', 'Pool.pdf']);
      const sent = 'This file is part of a lease that was sent, so it stays as it is.';
      const target = { kind: 'unit', id: at.unit.id } as const;
      for (const to of [{ name: 'Swimming' }, { kind: 'OTHER' }, { target }] satisfies FileChange[])
        await expect(change(pool, to)).rejects.toMatchObject({ message: sent, status: 403 });
      await expect(files.delete(manager, pool)).rejects.toMatchObject({ status: 403 });
      expect(await found()).toEqual(Array(3).fill(['Pets.pdf', 'Pool.pdf']));

      expect(await change(pool, { leftOut: true })).toMatchObject({ leftOutAt: expect.any(Date) });
      expect(await found()).toEqual(Array(3).fill(['Pets.pdf']));
      await expect(files.getDocument(at.tom, pool)).rejects.toMatchObject({ status: 403 });
      expect((await files.getDocument(manager, pool)).name).toBe('Pool.pdf');
      // Nobody can sign the copy that says something else.
      expect(await status()).toBe('NOT_SENT');
      await expect(readSigningAgreement(at.tom, leaseId, client)).rejects.toThrow(
        'Ask the manager to send a new version.',
      );
      expect(await send()).toEqual(['Pets.pdf']);
      expect(await status()).toBe('SENT');

      await change(pool, { leftOut: false });
      expect(await found()).toEqual(Array(3).fill(['Pets.pdf', 'Pool.pdf']));
      expect(await send()).toEqual(['Pets.pdf', 'Pool.pdf']);
    }));

  it('is part of the lease from the moment that it is sent', () =>
    sending(async (at) => {
      const { client, manager, pets, send } = at;
      const refusal = {
        ...{ message: 'This file is part of a lease that was sent, so it stays as it is.' },
        status: 403,
      };
      const late = await slower(client, send);
      await expect(late.change(manager, pets, { name: 'Dogs' })).rejects.toMatchObject(refusal);
      const spa = await at.add('Spa.pdf');
      const later = await slower(client, send);
      await expect(later.delete(manager, spa)).rejects.toMatchObject(refusal);
      expect((await at.found())[0]).toEqual(['Pets.pdf', 'Pool.pdf', 'Spa.pdf']);
    }));

  it('stands for as long as everyone’s signatures do', () =>
    sending(async (at) => {
      const { change, client, files, pool, send, sign, status, tom, olive, leaseId } = at;
      await send();
      for (const who of [tom, olive]) await sign(leaseId, who);
      expect(await status()).toBe('SIGNED');
      await expect(change(pool, { leftOut: true })).rejects.toMatchObject({
        message: 'This file was signed with the lease.',
      });
      // Other terms want other signatures.
      await client.lease.update({ where: { id: leaseId }, data: { monthlyRent: '1650' } });
      await change(pool, { leftOut: true });
      expect(await send()).toEqual(['Pets.pdf']);
      expect((await at.found())[0]).not.toContain('Pool.pdf');
      // Whoever signed it can still read what they signed. Whoever comes later can't.
      expect((await files.getDocument(tom, pool)).name).toBe('Pool.pdf');
      const { id: tenantId } = await client.tenant.create({
        data: { organizationId: at.organizationId, name: 'Zoe Zimmer' },
      });
      await client.leaseTenant.create({
        data: { organizationId: at.organizationId, leaseId, tenantId },
      });
      const zoe = { ...tom, tenantId, subjectId: 'zoe' };
      expect((await files.getDocument(zoe, at.pets)).name).toBe('Pets.pdf');
      await expect(files.getDocument(zoe, pool)).rejects.toMatchObject({ status: 403 });
    }));

  it('is changed by one of two people at the same moment', async () => {
    const h = await listingLandlord(prisma, now);
    Object.assign(app, { client: prisma, storage: memory() });
    vi.stubEnv('PHOTO_LIMIT_PER_UNIT', '1');
    const files = await createPrismaFileService();
    const manager = { organizationId: h.organizationId, subjectId: 'x', role: 'MANAGER' } as const;
    const to = (id: string): FileChange => ({ target: { kind: 'unit', id } });
    /** What both of them were answered. */
    async function atOnce(...changes: [id: string, change: FileChange][]) {
      const answers = await Promise.allSettled(
        changes.map(async ([id, change], index) => {
          const file = await files.getDocument(manager, id);
          const plan = (current: typeof file) => planChange(current, change, now);
          return changeDocument([prisma, other][index], file, plan, () => 1);
        }),
      );
      return answers.map((one) => (one.status === 'fulfilled' ? '' : one.reason.message)).sort();
    }
    const slow = ['', 'This file has changed. Reload the page.'];
    const at = async (unitId: string) => prisma.document.count({ where: { unitId } });
    try {
      for (let round = 0; round < 5; round++) {
        const [one, two, free, free2] = [
          ...[await h.vacant(), await h.vacant()],
          ...[await h.vacant(), await h.vacant()],
        ];
        const door = await h.photo('Door.jpg', { unitId: one });
        const hall = await h.photo('Hall.jpg', { unitId: two });
        // There is room for one of them.
        const [done, refused] = await atOnce([door, to(free)], [hall, to(free)]);
        expect([done, refused]).toEqual(['', expect.stringContaining('Photo limit reached')]);
        expect(await at(free)).toBe(1);
        // The one that is there goes to one of two homes.
        const { id } = await prisma.document.findFirstOrThrow({ where: { unitId: free } });
        const empty = id === door ? one : two;
        expect(await atOnce([id, to(free2)], [id, to(empty)])).toEqual(slow);
        expect((await at(free2)) + (await at(empty))).toBe(1);
        // A paper is among no photos that keep them apart.
        const note = await h.photo('Note.pdf', { kind: 'NOTICE', mimeType: PDF });
        expect(await atOnce([note, { kind: 'OTHER' }], [note, { kind: 'LEASE' }])).toEqual(slow);
      }
    } finally {
      await prisma.organization.delete({ where: { id: h.organizationId } });
    }
  });

  it('waits while somebody has its lease', async () => {
    const h = await listingLandlord(prisma, now);
    Object.assign(app, { client: other, storage: memory() });
    const files = await createPrismaFileService();
    const manager = { organizationId: h.organizationId, subjectId: 'x', role: 'MANAGER' } as const;
    try {
      const [{ id: leaseId }, next] = [await h.lease(), await h.lease()];
      const pets = await h.photo('Pets.pdf', { kind: 'ADDENDUM', unitId: null, leaseId });
      const keys = await h.photo('Keys.pdf', { kind: 'NOTICE', unitId: null, leaseId: next.id });
      const target = { kind: 'lease', id: leaseId } as const;
      // The lease it is with, and the one it comes to.
      for (const [id, change] of [
        [pets, { name: 'Dogs' }],
        [keys, { target }],
      ] satisfies [string, FileChange][]) {
        const changed = await prisma.$transaction(
          async (tx) => {
            const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`
              SELECT pg_backend_pid() AS "pid" FROM "Lease" WHERE "id" = ${leaseId} FOR UPDATE`;
            const answer = files.change(manager, id, change);
            const waits = async () =>
              expect(
                await prisma.$queryRaw`
                  SELECT "pid" FROM pg_stat_activity WHERE ${pid} = ANY(pg_blocking_pids("pid"))`,
              ).toHaveLength(1);
            await vi.waitFor(waits, { timeout: 10_000 });
            return { answer };
          },
          { timeout: 20_000 },
        );
        expect(await changed.answer).toMatchObject({ leaseId });
      }
    } finally {
      await prisma.organization.delete({ where: { id: h.organizationId } });
    }
  });
});
