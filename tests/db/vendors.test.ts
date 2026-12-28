import type { PrismaClient } from '@prisma/client';
import { afterAll, describe, expect, it } from 'vitest';
import { connect } from '@/lib/db/connect';
import {
  deleteVendor,
  loadVendors,
  mergeVendor,
  parseVendor,
  saveVendor,
  vendorNamed,
  type VendorInput,
} from '@/lib/maintenance/vendors';
import { createLandlord } from './landlord';
import { rolledBack } from './rolled-back';
import { whileOpen } from './while-open';

/** The list of who does repairs: added, put right, made one of two, taken off. */
const now = new Date('2026-12-28T15:00:00.000Z');
const vendor = (name: string, over: Partial<VendorInput> = {}): VendorInput => ({
  ...{ name, trade: null, phone: null, email: null },
  ...over,
});

async function office(client: PrismaClient) {
  const { organizationId, home } = await createLandlord(client, now);
  const unitId = await home();
  const { propertyId } = await client.unit.findUniqueOrThrow({ where: { id: unitId } });
  const list = async () =>
    (await loadVendors(organizationId, client)).map(({ name, repairs, open, done }) => [
      ...[name, repairs, open, done],
    ]);
  return {
    ...{ organizationId, client, list },
    add: async (name: string, over?: Partial<VendorInput>) => {
      expect(await saveVendor(organizationId, null, vendor(name, over), client)).toEqual({
        saved: true,
      });
      return (await client.vendor.findFirstOrThrow({ where: { organizationId, name } })).id;
    },
    repair: async (vendorId: string | null, vendorName: string | null, status = 'ASSIGNED') =>
      (
        await client.maintenanceRequest.create({
          data: {
            ...{ organizationId, propertyId, unitId, title: 'Leak', vendorId, vendorName },
            status: status as 'ASSIGNED' | 'DONE',
          },
        })
      ).id,
    doneBy: async (id: string) => {
      const { vendorId, vendorName } = await client.maintenanceRequest.findUniqueOrThrow({
        where: { id },
      });
      return { vendorId, vendorName };
    },
    read: (id: string) => client.vendor.findUnique({ where: { id } }),
  };
}
type Office = Awaited<ReturnType<typeof office>>;

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('vendors (PostgreSQL)', () => {
  const [prisma, other] = [connect(), connect()];
  afterAll(() => Promise.all([prisma.$disconnect(), other.$disconnect()]));
  const test = (run: (h: Office) => Promise<void>) =>
    rolledBack(prisma, async (client) => run(await office(client)));

  it('are listed by name with how much there is to do, and how much they did', () =>
    test(async ({ client, organizationId, add, repair, list }) => {
      const contact = { trade: 'Plumbing', phone: '512-555-0147', email: 'al@example.test' };
      const [zed, al] = [await add('Zed'), await add('al & Sons', contact)];
      expect(await list()).toEqual([
        ['al & Sons', 0, 0, 0],
        ['Zed', 0, 0, 0],
      ]);
      await repair(al, 'al & Sons');
      await repair(al, 'al & Sons', 'IN_PROGRESS');
      await repair(al, 'al & Sons', 'DONE');
      await repair(zed, 'Zed', 'CANCELLED');
      await repair(null, 'Somebody');
      expect(await list()).toEqual([
        ['al & Sons', 3, 2, 1],
        ['Zed', 1, 0, 0],
      ]);
      expect(await loadVendors(organizationId, client)).toMatchObject([{ id: al, ...contact }, {}]);
      const theirs = await office(client);
      expect(await theirs.list()).toEqual([]);
    }));

  it('can be put right, and their repairs go by the new name', () =>
    test(async ({ client, organizationId, add, repair, doneBy, read }) => {
      const [al, bo] = [await add('Al'), await add('Bo')];
      const [mine, other] = [await repair(al, 'Al', 'DONE'), await repair(bo, 'Bo')];
      const input = vendor('Al & Sons', { trade: 'Plumbing', phone: '512-555-0147' });
      expect(await saveVendor(organizationId, al, input, client)).toEqual({ saved: true });
      expect(await read(al)).toMatchObject(input);
      expect(await doneBy(mine)).toEqual({ vendorId: al, vendorName: 'Al & Sons' });
      expect(await doneBy(other)).toEqual({ vendorId: bo, vendorName: 'Bo' });
      // Their own name in other letters is no other vendor.
      const louder = { ...input, name: 'AL & SONS', phone: null };
      expect(await saveVendor(organizationId, al, louder, client)).toEqual({ saved: true });
      expect(await read(al)).toMatchObject(louder);
    }));

  it('are on the list once, whatever the capitals', () =>
    test(async ({ client, organizationId, add, read }) => {
      const [al, bo] = [await add('Al_s 100%'), await add('Bo')];
      const save = (id: string | null, name: string) =>
        saveVendor(organizationId, id, vendor(name), client);
      expect(await save(null, 'al_s 100%')).toEqual({
        problems: { name: 'Al_s 100% is on the list already.' },
      });
      expect(await save(bo, 'AL_S 100%')).toEqual({
        problems: { name: 'Al_s 100% is on the list already. Merge the two instead.' },
      });
      expect(await read(bo)).toMatchObject({ name: 'Bo' });
      // Signs with a meaning of their own are letters here.
      expect(await save(bo, 'Al%')).toEqual({ saved: true });
      expect(await save(null, 'Alxs 100%')).toEqual({ saved: true });
      const theirs = await office(client);
      await theirs.add('Al_s 100%');
      expect(await read(al)).toMatchObject({ name: 'Al_s 100%' });
    }));

  it('can be made one of two', () =>
    test(async ({ client, organizationId, add, repair, doneBy, read, list }) => {
      const from = await add('Al', { trade: 'Pipes', phone: '512-555-0147', email: 'a@b.test' });
      const into = await add('Al & Sons', { trade: 'Plumbing' });
      const repairs = [await repair(from, 'Al'), await repair(into, 'Al & Sons', 'DONE')];
      const beside = await repair(null, 'Al');
      expect(await mergeVendor(organizationId, from, into, client)).toEqual({ saved: true });
      for (const id of repairs)
        expect(await doneBy(id)).toEqual({ vendorId: into, vendorName: 'Al & Sons' });
      expect(await doneBy(beside)).toEqual({ vendorId: null, vendorName: 'Al' });
      // What the other knew already stays, and what it didn't is filled in.
      expect(await read(into)).toMatchObject({
        ...{ name: 'Al & Sons', trade: 'Plumbing', phone: '512-555-0147', email: 'a@b.test' },
      });
      expect(await read(from)).toBeNull();
      expect(await list()).toEqual([['Al & Sons', 2, 1, 1]]);
    }));

  it('can’t be made one with nobody, themselves or another landlord’s', () =>
    test(async ({ client, organizationId, add, repair, doneBy, list }) => {
      const al = await add('Al');
      const mine = await repair(al, 'Al');
      const theirs = await office(client);
      const bo = await theirs.add('Bo');
      const merge = (id: string, into: string) => mergeVendor(organizationId, id, into, client);
      for (const into of ['', al])
        expect(await merge(al, into)).toEqual({ problems: { into: 'Choose a vendor.' } });
      for (const into of [bo, 'gone'])
        expect(await merge(al, into)).toEqual({ problems: { into: 'This vendor was removed.' } });
      expect(await merge(bo, al)).toEqual({ problems: {}, message: 'This vendor was removed.' });
      expect(await doneBy(mine)).toEqual({ vendorId: al, vendorName: 'Al' });
      expect(await list()).toEqual([['Al', 1, 1, 0]]);
      expect(await theirs.list()).toEqual([['Bo', 0, 0, 0]]);
    }));

  it('can be taken off, and what they did still says so', () =>
    test(async ({ client, organizationId, add, repair, doneBy, list }) => {
      const [al, bo] = [await add('Al'), await add('Bo')];
      const [mine, other] = [await repair(al, 'Al', 'DONE'), await repair(bo, 'Bo')];
      expect(await deleteVendor(organizationId, al, client)).toEqual({});
      expect(await doneBy(mine)).toEqual({ vendorId: null, vendorName: 'Al' });
      expect(await doneBy(other)).toEqual({ vendorId: bo, vendorName: 'Bo' });
      expect(await list()).toEqual([['Bo', 1, 1, 0]]);
      expect(await deleteVendor(organizationId, al, client)).toEqual({
        message: 'This vendor was removed.',
      });
    }));

  it('are nobody else’s to change', () =>
    test(async ({ client, add, list }) => {
      const al = await add('Al');
      const { organizationId } = await office(client);
      const gone = 'This vendor was removed.';
      expect(await saveVendor(organizationId, al, vendor('Mine'), client)).toEqual({
        ...{ problems: {}, message: gone },
      });
      expect(await deleteVendor(organizationId, al, client)).toEqual({ message: gone });
      expect(await list()).toEqual([['Al', 0, 0, 0]]);
    }));

  it('lose nothing that somebody else is just saving', async () => {
    const h = await office(prisma);
    const { organizationId, add, repair, doneBy } = h;
    try {
      const [al, bo] = [await add('Al'), await add('Bo')];
      const id = await repair(null, null);
      // A repair is given to one that becomes another.
      const given = { vendorId: al, vendorName: 'Al' };
      const merged = await whileOpen(
        prisma,
        (tx) => tx.maintenanceRequest.update({ where: { id }, data: given }),
        () => mergeVendor(organizationId, al, bo, other),
      );
      expect(merged).toEqual({ saved: true });
      expect(await doneBy(id)).toEqual({ vendorId: bo, vendorName: 'Bo' });
      // One gets another name and is taken off.
      const gone = await whileOpen(
        prisma,
        async (tx) => {
          await tx.vendor.update({ where: { id: bo }, data: { name: 'Bo & Sons' } });
          const vendorName = 'Bo & Sons';
          await tx.maintenanceRequest.update({ where: { id }, data: { vendorName } });
        },
        () => deleteVendor(organizationId, bo, other),
      );
      expect(gone).toEqual({});
      expect(await doneBy(id)).toEqual({ vendorId: null, vendorName: 'Bo & Sons' });
      // Two type the same new name.
      const cy = await whileOpen(
        prisma,
        (tx) => tx.vendor.create({ data: { organizationId, name: 'Cy' } }),
        () => other.$transaction((tx) => vendorNamed(tx, organizationId, 'Cy')),
      );
      expect(await prisma.vendor.findMany({ where: { organizationId } })).toEqual([cy]);
    } finally {
      await prisma.organization.delete({ where: { id: organizationId } });
    }
  });
});

describe('what is typed about a vendor', () => {
  const typed = (over: Record<string, string>) => {
    const form = new FormData();
    for (const [name, value] of Object.entries(over)) form.set(name, value);
    return parseVendor(form);
  };

  it('is kept without a space too many', () => {
    expect(
      typed({
        ...{ name: '  Al  &   Sons ', trade: ' Pipes  and drains ' },
        ...{ phone: ' 512-555-0147 ', email: ' Al@Example.test ' },
      }),
    ).toEqual({
      ok: true,
      data: {
        ...{ name: 'Al & Sons', trade: 'Pipes and drains' },
        ...{ phone: '512-555-0147', email: 'al@example.test' },
      },
    });
    expect(typed({ name: 'Al' })).toEqual({ ok: true, data: vendor('Al') });
    expect(typed({ name: 'x'.repeat(80), trade: 'y'.repeat(80) })).toMatchObject({ ok: true });
  });

  it('is refused where nobody could be reached by it', () => {
    const problems = (over: Record<string, string>) => {
      const read = typed(over);
      return read.ok ? {} : read.problems;
    };
    expect(problems({ name: ' ' })).toEqual({ name: 'Enter a name.' });
    expect(problems({ name: 'x'.repeat(81), trade: 'y'.repeat(81) })).toEqual({
      ...{ name: 'Use up to 80 characters.', trade: 'Use up to 80 characters.' },
    });
    expect(Object.keys(problems({ name: 'Al', phone: '12', email: 'al' })).sort()).toEqual([
      ...['email', 'phone'],
    ]);
  });
});
