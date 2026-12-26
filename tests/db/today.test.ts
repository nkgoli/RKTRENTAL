import { PrismaClient } from '@prisma/client';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { smallLease } from '../lease-create/small-lease';
import { helper, manager } from '../support/team';
import { createDraft, createHome } from './home';
import { createLandlord, d } from './landlord';
import { messageLandlord } from './message-landlord';
import { rolledBack } from './rolled-back';

vi.mock('@/lib/notifications/history', () => ({ emailTrouble: async () => null }));

import { readToday } from '@/lib/today/load';
import { tasksOf } from '@/lib/today/tasks';

const now = new Date('2026-12-24T15:00:00.000Z');

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('Today (PostgreSQL)', () => {
  const prisma = new PrismaClient();
  afterAll(() => prisma.$disconnect());

  it('has the leases that wait for one’s own signature, and for nobody else’s', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, lease, tenant } = await createLandlord(client, now);
      const user = (name: string) =>
        client.user.create({
          data: {
            organizationId,
            role: 'MANAGER',
            name,
            email: `${name}@${organizationId}.test`.toLowerCase(),
          },
        });
      const [jordan, kim] = [await user('Jordan'), await user('Kim')];
      /** A lease for next year that somebody has to sign. */
      const sentOut = async (who: string, sent: string, signer = jordan) => {
        const one = await lease({
          tenantId: await tenant(who),
          startDate: d('2027-01-01'),
          endDate: d('2027-12-31'),
          eSignStatus: 'SENT',
        });
        const party = {
          role: 'OWNER',
          userId: signer.id,
          expectedName: signer.name,
          expectedEmail: signer.email,
        };
        const agreement = await client.leaseAgreement.create({
          data: {
            organizationId,
            leaseId: one.id,
            version: 1,
            snapshot: { parties: [party] },
            snapshotHash: 'a'.repeat(64),
            createdAt: d(sent),
            parties: { create: party },
          },
        });
        return { ...one, agreementId: agreement.id };
      };
      const later = await sentOut('Later Lee', '2026-12-23');
      const first = await sentOut('First Fox', '2026-12-20');
      await sentOut('For Kim', '2026-12-20', kim);
      const { agreementId } = await sentOut('Signed Sue', '2026-12-20');
      await client.leaseAgreementParty.updateMany({
        where: { agreementId },
        data: {
          signedAt: d('2026-12-21'),
          fullName: 'Jordan',
          email: jordan.email,
          phone: '(512) 555-0100',
          consent: true,
          consentVersion: '1',
          authenticatedSubjectId: jordan.id,
          authenticatedEmail: jordan.email,
          authenticationVersion: 1,
          sessionIssuedAt: 1,
        },
      });
      const changed = await sentOut('Newer Ned', '2026-12-20');
      await client.leaseAgreement.update({
        where: { id: changed.agreementId },
        data: { supersededAt: d('2026-12-21') },
      });
      const calledOff = await sentOut('Called Off', '2026-12-20');
      await client.lease.update({ where: { id: calledOff.id }, data: { status: 'TERMINATED' } });

      const seen = async (id: string) =>
        (await readToday({ ...manager(organizationId), subjectId: id }, now, client)).toSign;
      expect(await seen(jordan.id)).toEqual([
        { lease: first.id, home: first.unitId, who: 'First Fox', sent: '2026-12-20' },
        { lease: later.id, home: later.unitId, who: 'Later Lee', sent: '2026-12-23' },
      ]);
      expect((await seen(kim.id)).map(({ who }) => who)).toEqual(['For Kim']);
      const { now: waits } = tasksOf(
        await readToday({ ...manager(organizationId), subjectId: jordan.id }, now, client),
      );
      expect(waits.map(({ what, where, act }) => [what, where.at(-1), act])).toEqual([
        ['Lease to sign', 'First Fox', { label: 'Sign', href: `/sign/leases/${first.id}` }],
        ['Lease to sign', 'Later Lee', { label: 'Sign', href: `/sign/leases/${later.id}` }],
      ]);
    }));

  it('has the leases that are still being written, once they are about to start', () =>
    rolledBack(prisma, async (client) => {
      const h = await createHome(client);
      const { leaseId } = await createDraft(client, h, {
        template: smallLease(),
        startDate: '2027-01-15',
        endDate: '2028-01-14',
      });
      const { organizationId } = h;
      const viewer = { ...manager(organizationId), subjectId: h.owner.id };
      const seen = await readToday(viewer, now, client);
      const home = seen.homes.buildings[0].homes.find(({ id }) => id === h.unit.id);
      expect(home?.draft).toMatchObject({ id: leaseId, from: '2027-01-15', who: 'Tom Tenant' });
      expect(tasksOf(seen).now.map(({ what, when, act }) => [what, when, act])).toEqual([
        ['Lease to finish', 'From Jan 15', { label: 'Open', href: `/leases/new?draft=${leaseId}` }],
      ]);
      expect(tasksOf(await readToday(viewer, d('2026-12-01'), client)).now).toEqual([]);
    }));

  it('has the messages that wait, for whoever writes to the tenants', () =>
    rolledBack(prisma, async (client) => {
      const o = await messageLandlord(client, now);
      const { organizationId, jordan, alex, dana, kim } = o;
      const tasks = async (viewer: Parameters<typeof readToday>[0], minutes = 60) =>
        tasksOf(await readToday(viewer, o.after(minutes), client)).now.filter(
          ({ key }) => key === 'message',
        );
      const viewer = { ...manager(organizationId), subjectId: jordan.id };
      expect(await tasks(viewer)).toEqual([]);
      await o.write(alex, [alex], 'The heating is off.');
      expect(await tasks(viewer)).toMatchObject([
        {
          what: 'Message from Alex Rivera',
          where: ['Maple Court', 'The heating is off.'],
          act: { label: 'Reply', href: `/inbox?with=${alex.id}` },
        },
      ]);
      await o.write(kim, [dana, kim], 'Is the pool open?', 1);
      expect(await tasks(viewer)).toMatchObject([
        {
          what: 'New messages',
          where: ['Kim Lee', 'Alex Rivera'],
          act: { label: 'Read', href: '/inbox' },
        },
      ]);
      const hope = { ...helper(organizationId, 'LEASING'), subjectId: jordan.id };
      expect(await tasks(hope)).toHaveLength(1);
      const hank = { ...helper(organizationId, 'REPAIRS', 'MONEY'), subjectId: jordan.id };
      expect(await tasks(hank)).toEqual([]);
      for (const people of [[alex], [dana, kim]])
        await o.write(jordan, people, 'I’ll look at it.', 2);
      expect(await tasks(viewer)).toEqual([]);
    }));
});
