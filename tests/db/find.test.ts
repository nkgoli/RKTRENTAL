import { PrismaClient } from '@prisma/client';
import { afterAll, describe, expect, it } from 'vitest';
import { search } from '@/lib/find/search';
import { createLandlord, d } from './landlord';
import { rolledBack } from './rolled-back';

const now = new Date('2026-12-24T15:00:00.000Z');

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('Find (PostgreSQL)', () => {
  const prisma = new PrismaClient();
  afterAll(() => prisma.$disconnect());

  it('finds people, homes and files by any of their words, and only this landlord’s', () =>
    rolledBack(prisma, async (client) => {
      const landlord = await createLandlord(client, now);
      const { organizationId, lease, tenant, home } = landlord;
      const find = async (typed: string) => {
        const { people, homes, files, one } = await search(organizationId, typed, { now, client });
        const short = (hits: typeof people) =>
          hits.map(({ title, sub, href }) => [title, sub, href]);
        return { people: short(people), homes: short(homes), files: short(files), one };
      };
      const name = async (id: string, number: string) =>
        client.unit.update({ where: { id }, data: { number } });

      const { id, unitId } = await lease({ startDate: d('2026-12-01'), endDate: d('2027-11-30') });
      await name(unitId, '2A');
      const vacant = await home();
      await name(vacant, '3B');
      const contact = { phone: '5125550176', email: 'casey@example.test' };
      const casey = await tenant('Casey Rivera');
      await client.tenant.update({ where: { id: casey }, data: contact });
      const file = await client.document.create({
        data: {
          organizationId,
          leaseId: id,
          name: 'Signed lease.pdf',
          kind: 'LEASE',
          storageKey: 'a',
          sizeBytes: 1,
          mimeType: 'application/pdf',
        },
      });
      await client.document.create({
        data: {
          organizationId,
          leaseId: id,
          name: 'Rivera passport',
          kind: 'ID',
          storageKey: 'b',
          sizeBytes: 1,
          mimeType: 'application/pdf',
        },
      });
      const template = await client.leaseTemplate.create({
        data: { organizationId, name: 'Texas lease', defaultFees: [] },
      });
      const stranger = await createLandlord(client, now);
      await stranger.tenant('Alma Rivera');

      const alex = ['Alex Rivera', 'Maple Court 2A', `/properties?home=${unitId}`];
      // Who lives here comes before who moved out, whatever their names are.
      expect((await find('rivera')).people).toEqual([
        alex,
        ['Casey Rivera', 'Moved out', `/tenants/${casey}`],
      ]);
      expect(await find('ALEX riv')).toEqual({
        people: [alex],
        homes: [],
        // Their papers are what is wanted next.
        files: [['Signed lease.pdf', 'Maple Court 2A', `/api/files/${file.id}/preview`]],
        one: { id: unitId, name: 'Maple Court 2A', lives: true },
      });
      expect((await find('0176')).people).toEqual([
        ['Casey Rivera', 'Moved out', `/tenants/${casey}`],
      ]);
      expect((await find('casey@example')).people).toHaveLength(1);

      expect(await find('maple 3b')).toEqual({
        people: [],
        homes: [['Maple Court 3B', 'Vacant', `/properties?home=${vacant}`]],
        files: [],
        one: { id: vacant, name: 'Maple Court 3B', lives: false },
      });
      // Every home of a building has its name: the building stands for them.
      const { homes, one } = await find('maple');
      expect(homes.map(([title, sub]) => [title, sub])).toEqual([['Maple Court', '2 homes']]);
      expect(one).toBeNull();

      expect((await find('lease')).files).toEqual([
        ['Signed lease.pdf', 'Maple Court 2A', `/api/files/${file.id}/preview`],
        ['Texas lease', 'Lease template', `/leases/templates/${template.id}`],
      ]);
      // Papers that say who somebody is are not for finding.
      expect((await find('passport')).files).toEqual([]);
      for (const typed of ['', '   ', 'alma', '%', 'maple oak'])
        expect(await find(typed)).toEqual({ people: [], homes: [], files: [], one: null });
    }));
});
