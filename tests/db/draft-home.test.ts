import type { PrismaClient } from '@prisma/client';
import { afterAll, describe, expect, it } from 'vitest';
import { connect } from '@/lib/db/connect';
import { sendLeaseForSignature } from '@/lib/esign/service';
import { loadLeaseDraft, saveLeaseDraft } from '@/lib/lease-create/drafts';
import { newLeaseDraft, renewalDraft } from '@/lib/lease-create/start';
import type { WizardDraft } from '@/lib/lease-create/types';
import { changeHome, homesToChoose, type MoveOptions } from '@/lib/leases/home';
import { activateLease, terminateLease } from '@/lib/leases/service';
import { createDraft, createHome } from './home';
import { notesOn } from './notes';
import { rolledBack } from './rolled-back';

const now = new Date('2026-12-20T15:00:00Z');
const BY = 'Jordan Mills';
const MOVED = 'Moved from Test Oaks 1 to Oak Row 7';

/** What a lease says about its home, once it is for another one. */
describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('the words of another home', () => {
  const prisma = connect();
  afterAll(() => prisma.$disconnect());

  /** Test Oaks 1 and 2 belong to Olive Owner. Oak Row 7 is somebody else's, in California. */
  async function landlord(client: PrismaClient) {
    const h = await createHome(client);
    const { organizationId } = h;
    const owen = await client.user.create({
      data: {
        ...{ organizationId, role: 'OWNER', name: 'Owen Other' },
        email: `owen-${organizationId}@example.test`,
      },
    });
    const { units } = await client.property.create({
      data: {
        ...{ organizationId, ownerId: owen.id, name: 'Oak Row', type: 'MULTI_UNIT' },
        ...{ street: '2 Oak St', city: 'Fresno', state: 'CA', postalCode: '93701' },
        ...{ yearBuilt: 1970, hasSharedLaundry: true, isFloodZone: true },
        units: { create: { number: '7', hasBalconyPatio: true, listedRent: '1700.00' } },
      },
      include: { units: true },
    });
    const move = (leaseId: string, unitId: string, over: MoveOptions = {}) =>
      changeHome(organizationId, leaseId, unitId, { client, now, actorName: BY, ...over });
    const load = async (leaseId: string) =>
      (await loadLeaseDraft(organizationId, leaseId, client))!;
    const read = (leaseId: string) => client.lease.findUniqueOrThrow({ where: { id: leaseId } });
    const said = async (leaseId: string) =>
      (await notesOn(client, { leaseId, kind: 'NOTE' })).map(({ actorName, message }) => [
        ...[actorName, message],
      ]);
    /** The first clause names the landlord, the home and the tenants. */
    const premises = async (leaseId: string) =>
      ((await read(leaseId)).termsSnapshot as { items: { body: string }[] }).items[0].body;
    const [oak] = units;
    const draft = (change?: Partial<WizardDraft>, unit = h.unit) =>
      createDraft(client, { ...h, unit }, change);
    return { ...h, owen, oak: oak.id, oakRow: oak, move, load, read, said, premises, draft };
  }

  it('follow a lease that is still being written, and nothing else in it changes', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { organizationId, oak } = h;
      const { leaseId, savedAt } = await h.draft({ lessorPhone: '(512) 555-0100' });
      const before = await h.load(leaseId);
      await expect(h.move(leaseId, h.unit.id)).rejects.toThrow('This has changed.');
      await h.move(leaseId, oak);
      const after = await h.load(leaseId);
      expect(after).toEqual({
        ...before,
        unitId: oak,
        savedAt: expect.any(String),
        draft: {
          ...before.draft,
          ...{ unitId: oak, propertyAddress: '2 Oak St, Unit 7, Fresno, CA 93701' },
          ...{ propertyState: 'CA', yearBuilt: 1970 },
          ...{ balconyPatio: true, sharedLaundry: true, floodZone: true },
          // Where the other landlord can be reached is still to be said.
          ...{ lessorName: 'Owen Other', lessorEmail: h.owen.email },
          ...{ lessorAddress: '', lessorPhone: '' },
        },
      });
      expect(after.draft).toMatchObject({ monthlyRent: '1500', deposit: '1500' });
      expect(await h.read(leaseId)).toMatchObject({ unitId: oak, status: 'DRAFT' });
      expect(await h.said(leaseId)).toEqual([[BY, MOVED]]);
      expect(
        await client.unit.count({ where: { organizationId, status: { not: 'VACANT' } } }),
      ).toBe(0);
      // Whoever still has it open hears of it before they save over it.
      const late = { leaseId, step: 5, draft: before.draft, basedOn: savedAt };
      expect(await saveLeaseDraft(organizationId, late, client)).toMatchObject({
        ...{ ok: false, theirs: { unitId: oak } },
      });
    }));

  it('are the ones the other landlord had before', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const own = { lessorName: 'Owen Other LLC', lessorAddress: '9 Bay St', lessorPhone: '' };
      const earlier = { lessorName: 'Owen Other', lessorAddress: '1 Old St' };
      const { leaseId: first } = await h.draft(earlier, h.oakRow);
      await client.leaseDraft.update({
        where: { leaseId: first },
        data: { updatedAt: new Date('2026-01-01') },
      });
      await h.draft({ ...own, lessorEmail: 'office@example.test' }, h.oakRow);
      const { leaseId } = await h.draft({ lessorPhone: '(512) 555-0100' });
      await h.move(leaseId, h.oak);
      expect((await h.load(leaseId)).draft).toMatchObject({
        ...{ ...own, lessorEmail: 'office@example.test' },
      });
    }));

  it('keep the landlord where the home has the same owner', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      await h.draft({ lessorName: 'Olive Owner' }, h.otherUnit);
      const { leaseId } = await h.draft({ lessorName: 'Olive & Sons', balconyPatio: true });
      await h.move(leaseId, h.otherUnit.id);
      expect((await h.load(leaseId)).draft).toMatchObject({
        ...{ propertyAddress: '1 Test St, Unit 2, Austin, TX 78701', balconyPatio: false },
        lessorName: 'Olive & Sons',
      });
      expect(await h.said(leaseId)).toEqual([[BY, 'Moved from Test Oaks 1 to Test Oaks 2']]);
    }));

  it('take the listed rent, and a deposit of one month with it', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { organizationId, oak } = h;
      const choices = (leaseId: string) => homesToChoose(organizationId, leaseId, { client, now });
      const { leaseId } = await h.draft();
      expect(await choices(leaseId)).toEqual({
        from: 'Test Oaks 1',
        rent: { cents: 150_000, isListed: true, withDeposit: true },
        buildings: [
          {
            ...{ id: expect.any(String), name: 'Oak Row' },
            homes: [
              {
                ...{ id: oak, name: 'Oak Row 7', who: 'Vacant', problem: null, swap: null },
                ...{ signed: false, sent: false, rentCents: 170_000 },
              },
            ],
          },
          {
            ...{ id: h.property.id, name: 'Test Oaks' },
            homes: [
              {
                ...{ id: h.otherUnit.id, name: 'Test Oaks 2', who: 'Vacant', problem: null },
                ...{ swap: null, signed: false, sent: false, rentCents: 150_000 },
              },
            ],
          },
        ],
      });
      await h.move(leaseId, oak, { listed: true });
      expect((await h.load(leaseId)).draft).toMatchObject({ monthlyRent: '1700', deposit: '1700' });
      const amounts = async (id: string) => {
        const { monthlyRent, deposit } = await h.read(id);
        return [monthlyRent, deposit].map(Number);
      };
      expect(await amounts(leaseId)).toEqual([1700, 1700]);

      const own = await h.draft({ monthlyRent: '1450', deposit: '500' });
      expect((await choices(own.leaseId))!.rent).toEqual({
        ...{ cents: 145_000, isListed: false, withDeposit: false },
      });
      await h.move(own.leaseId, oak, { listed: true });
      expect(await amounts(own.leaseId)).toEqual([1700, 500]);
      const without = await h.draft({ monthlyRent: '', deposit: '' });
      expect((await choices(without.leaseId))!.rent).toMatchObject({ cents: 0, isListed: true });

      // One that was made without the editor has only its columns.
      const row = await client.lease.create({
        data: {
          ...{ organizationId, unitId: h.unit.id, status: 'DRAFT' },
          ...{ startDate: new Date('2070-01-01'), endDate: new Date('2070-12-31') },
          ...{ monthlyRent: '1500.00', deposit: '1500.00' },
        },
      });
      await h.move(row.id, oak, { listed: true });
      expect(await amounts(row.id)).toEqual([1700, 1700]);
      expect(await client.leaseDraft.count({ where: { leaseId: row.id } })).toBe(0);
      expect((await h.load(row.id)).draft).toMatchObject({ unitId: oak, propertyState: 'CA' });
      // Nothing is listed for this one.
      await client.unit.update({ where: { id: h.otherUnit.id }, data: { listedRent: null } });
      await h.move(row.id, h.otherUnit.id, { listed: true });
      expect(await amounts(row.id)).toEqual([1700, 1700]);
    }));

  it('have to be sent again', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { organizationId, oak } = h;
      const { leaseId } = await h.draft();
      await sendLeaseForSignature(organizationId, leaseId, client);
      const sent = () =>
        client.leaseAgreement.findMany({ where: { leaseId }, orderBy: { version: 'asc' } });
      const offered = await homesToChoose(organizationId, leaseId, { client, now });
      expect(offered!.buildings.flatMap(({ homes }) => homes.map((one) => one.sent))).toEqual([
        ...[true, true],
      ]);
      await h.move(leaseId, oak);
      expect((await sent()).map(({ supersededAt }) => Boolean(supersededAt))).toEqual([true]);
      expect(await h.read(leaseId)).toMatchObject({ eSignStatus: 'NOT_SENT', unitId: oak });
      // The other home has an owner who signs, too.
      const { draft } = await h.load(leaseId);
      const input = { leaseId, step: 5, draft: { ...draft, lessorAddress: '9 Bay St' } };
      await saveLeaseDraft(organizationId, input, client);
      await sendLeaseForSignature(organizationId, leaseId, client);
      const [, { snapshot }] = await sent();
      expect(snapshot).toMatchObject({
        ...{ unit: { id: oak }, lessor: { signingName: 'Owen Other' } },
        termsSnapshot: {
          items: expect.arrayContaining([
            expect.objectContaining({
              body: 'Owen Other rents 2 Oak St, Unit 7, Fresno, CA 93701 to Tom Tenant.',
            }),
          ]),
        },
      });
    }));

  it('are in the lease that runs, and in the one that is to renew it', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { organizationId, oak } = h;
      const { leaseId } = await h.draft();
      await activateLease(organizationId, leaseId, client);
      expect(await h.premises(leaseId)).toBe(
        'Olive Owner rents 1 Test St, Unit 1, Austin, TX 78701 to Tom Tenant.',
      );
      const renew = async () => {
        const draft = (await renewalDraft(organizationId, leaseId, client))!;
        const saved = await saveLeaseDraft(
          organizationId,
          { renewId: leaseId, step: 2, draft },
          client,
        );
        return (saved as { leaseId: string }).leaseId;
      };
      // One was called off, and another one is being written and was sent.
      const off = await renew();
      await activateLease(organizationId, off, client);
      await terminateLease(organizationId, off, client);
      const next = await renew();
      await expect(h.move(next, oak)).rejects.toMatchObject({
        ...{ message: 'This renews a lease. Change the home of that one.', field: undefined },
      });
      const sentFor = async () => {
        const offered = await homesToChoose(organizationId, leaseId, { client, now });
        return new Set(offered!.buildings.flatMap(({ homes }) => homes.map(({ sent }) => sent)));
      };
      expect(await sentFor()).toEqual(new Set([false]));
      await sendLeaseForSignature(organizationId, next, client);
      expect(await sentFor()).toEqual(new Set([true]));

      await h.move(leaseId, oak, { signatures: 'ask', confirmed: false });
      const here = 'Owen Other rents 2 Oak St, Unit 7, Fresno, CA 93701 to Tom Tenant.';
      expect(await h.premises(leaseId)).toBe(here);
      for (const id of [leaseId, off, next]) {
        expect(await h.read(id)).toMatchObject({ unitId: oak, eSignStatus: 'NOT_SENT' });
        expect((await h.said(id)).at(-1)).toEqual([BY, MOVED]);
      }
      expect(await h.load(next)).toMatchObject({
        ...{ unitId: oak, renewId: leaseId, step: 2 },
        draft: {
          ...{ propertyState: 'CA', sharedLaundry: true },
          ...{ lessorName: 'Owen Other', lessorAddress: '' },
        },
      });
      // Nothing can be filled in on one that runs, so it keeps the address it had.
      const running = await client.leaseDraft.findUniqueOrThrow({ where: { leaseId } });
      expect(running.data).toMatchObject({
        draft: { lessorName: 'Owen Other', lessorAddress: '100 Main Street' },
      });
      const homes = await client.unit.findMany({
        where: { organizationId },
        orderBy: { number: 'asc' },
      });
      expect(homes.map(({ number, status }) => [number, status])).toEqual([
        ['1', 'VACANT'],
        ['2', 'VACANT'],
        ['7', 'OCCUPIED'],
      ]);
    }));

  it('stay as they were signed, and are right again in the next lease', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { organizationId, oak } = h;
      const { leaseId } = await h.draft({ balconyPatio: true });
      await activateLease(organizationId, leaseId, client);
      const signed = await h.premises(leaseId);
      // Marked signed without a record of it, so nobody is asked.
      await client.lease.update({ where: { id: leaseId }, data: { eSignStatus: 'SIGNED' } });
      await h.move(leaseId, h.otherUnit.id, { signatures: 'ask' });
      expect(await h.premises(leaseId)).toBe(signed);
      expect(await renewalDraft(organizationId, leaseId, client)).toMatchObject({
        ...{ unitId: h.otherUnit.id, lessorName: 'Olive Owner', balconyPatio: false },
        propertyAddress: '1 Test St, Unit 2, Austin, TX 78701',
      });
      await h.move(leaseId, oak, { signatures: 'ask' });
      expect(await h.premises(leaseId)).toBe(signed);
      expect(await renewalDraft(organizationId, leaseId, client)).toMatchObject({
        ...{ unitId: oak, propertyState: 'CA', lessorName: 'Owen Other' },
        ...{ lessorEmail: h.owen.email, lessorAddress: '' },
        ...{ balconyPatio: true, sharedLaundry: true, floodZone: true },
      });
      // The next one for that home isn't Olive's either, and one for hers still is. Her address was
      // only on the lease that went, so it is asked for again.
      const start = async (unitId: string) => {
        const { lessorName, lessorAddress } = await newLeaseDraft(
          organizationId,
          { unitId },
          client,
        );
        return [lessorName, lessorAddress];
      };
      expect(await start(oak)).toEqual(['Owen Other', '']);
      expect(await start(h.unit.id)).toEqual(['Olive Owner', '']);
    }));
});
