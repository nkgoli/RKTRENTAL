import { afterAll, describe, expect, it } from 'vitest';
import { connect } from '@/lib/db/connect';
import { search } from '@/lib/find/search';
import type { Area } from '@/lib/auth/areas';
import { helper, manager } from '../support/team';
import { createLandlord, d } from './landlord';
import { rolledBack } from './rolled-back';

const now = new Date('2026-12-24T15:00:00.000Z');

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('Find (PostgreSQL)', () => {
  const prisma = connect();
  afterAll(() => prisma.$disconnect());

  it('finds people, homes and files by any of their words, and only this landlord’s', () =>
    rolledBack(prisma, async (client) => {
      const landlord = await createLandlord(client, now);
      const { organizationId, lease, tenant, home } = landlord;
      const find = async (typed: string) => {
        const { people, homes, files, one } = await search(manager(organizationId), typed, {
          now,
          client,
        });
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
      // What came with a message stays with it.
      const { id: messageId } = await client.message.create({
        data: {
          organizationId,
          side: 'TENANT',
          by: 'Casey Rivera',
          byId: casey,
          text: '',
          sendKey: 'the-lease-as-a-file',
        },
      });
      await client.document.create({
        data: {
          organizationId,
          messageId,
          name: 'Rivera lease.pdf',
          kind: 'OTHER',
          storageKey: 'c',
          sizeBytes: 1,
          mimeType: 'application/pdf',
        },
      });
      const template = await client.leaseTemplate.create({
        data: { organizationId, name: 'Texas lease', defaultFees: [] },
      });
      // No longer one to start from, so it doesn't come up.
      await client.leaseTemplate.create({
        data: { organizationId, name: 'Old lease', defaultFees: [], archivedAt: now },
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

  it('finds, for a helper, only what they can open', () =>
    rolledBack(prisma, async (client) => {
      const h = await createLandlord(client, now);
      const { organizationId } = h;
      const rented = await h.lease({ startDate: d('2025-12-01'), endDate: d('2026-11-30') });
      await h.post(now);
      const vacant = await h.home();
      const casey = await h.tenant('Casey Rivera');
      const names = { name: 'Rivera Holdings', email: 'rivera@example.test' };
      await client.user.create({ data: { organizationId, role: 'OWNER', ...names } });
      const riley = await client.application.create({
        data: {
          organizationId,
          unitId: vacant,
          applicantName: 'Riley Rivera',
          applicantEmail: 'riley@example.test',
        },
      });
      const file = {
        organizationId,
        leaseId: rented.id,
        kind: 'LEASE' as const,
        sizeBytes: 1,
        mimeType: 'application/pdf',
      };
      const lease = await client.document.create({
        data: { ...file, name: 'Rivera lease.pdf', storageKey: 'a' },
      });
      const letter = await client.document.create({
        data: { ...file, name: 'Rivera deposit letter.pdf', storageKey: 'b' },
      });
      await client.depositReturn.create({
        data: { organizationId, leaseId: rented.id, letterId: letter.id },
      });
      const template = await client.leaseTemplate.create({
        data: { organizationId, name: 'Rivera lease', defaultFees: [] },
      });

      const find = async (typed: string, ...areas: Area[]) => {
        const who = areas.length ? helper(organizationId, ...areas) : manager(organizationId);
        const found = await search(who, typed, { now, client });
        return [...found.people, ...found.files].map(({ title, mark, href }) => [
          title,
          mark,
          href,
        ]);
      };
      const home = `/properties?home=${rented.unitId}`;
      const moved = ['Casey Rivera', 'plain', `/tenants/${casey}`];
      const applied = ['Riley Rivera', 'plain', `/applications?applicant=${riley.id}`];
      const paper = ['Rivera lease.pdf', 'plain', `/api/files/${lease.id}/preview`];
      const sent = ['Rivera deposit letter.pdf', 'plain', `/api/files/${letter.id}/preview`];
      const wording = ['Rivera lease', 'plain', `/leases/templates/${template.id}`];
      const owner = ['Rivera Holdings', 'plain', '/owners'];

      const [alex, ...others] = await find('rivera');
      expect(alex).toEqual(['Alex Rivera', 'late', home]);
      expect(others).toHaveLength(6);
      expect(others).toEqual(expect.arrayContaining([moved, applied, paper, sent, wording]));
      expect(others.map(([title]) => title)).toContain(owner[0]);

      // Who does repairs hears who lives where, and nothing about the rent.
      expect(await find('rivera', 'REPAIRS')).toEqual([['Alex Rivera', 'plain', home]]);
      expect(await find('rivera', 'MONEY')).toEqual([['Alex Rivera', 'late', home]]);
      // What a deposit was spent on is in the letter.
      const leasing = await find('rivera', 'LEASING');
      expect(leasing.map(([title]) => title)).not.toContain(sent[0]);
      expect(leasing).toHaveLength(5);
      expect(leasing).toEqual(expect.arrayContaining([moved, applied, paper, wording]));
      // They look at the leases first, and this one goes on from month to month.
      expect(leasing[0]).toEqual(['Alex Rivera', 'way', home]);
      expect(await find('rivera', 'LEASING', 'MONEY')).toHaveLength(6);

      // A home is for everybody, vacant or not.
      const { number } = await client.unit.findUniqueOrThrow({ where: { id: vacant } });
      const { homes } = await search(helper(organizationId, 'REPAIRS'), `maple ${number}`, {
        now,
        client,
      });
      expect(homes.map(({ href }) => href)).toEqual([`/properties?home=${vacant}`]);
    }));
});
