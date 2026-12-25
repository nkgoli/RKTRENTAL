import { PrismaClient } from '@prisma/client';
import { afterAll, describe, expect, it } from 'vitest';
import { detailErrors, ownDetails, saveOwnDetails } from '../../src/lib/auth/own-details';
import { managerContact } from '../../src/lib/tenant-portal/contact';
import { rolledBack } from './rolled-back';

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')(
  'what a manager says about themselves (PostgreSQL)',
  () => {
    const client = new PrismaClient();
    afterAll(() => client.$disconnect());

    it('is what tenants see, and changing it signs nobody out', () =>
      rolledBack(client, async (client) => {
        const { id: organizationId } = await client.organization.create({
          data: { name: 'Jordan' },
        });
        const add = async (name: string, role: 'MANAGER' | 'TENANT' | 'OWNER', day: number) => {
          const { id } = await client.user.create({
            data: {
              organizationId,
              name,
              role,
              email: `${name.toLowerCase()}@own-details.test`,
              createdAt: new Date(Date.UTC(2026, 0, day)),
            },
          });
          return { subjectId: id, organizationId };
        };
        const morgan = await add('Morgan', 'MANAGER', 1);
        const jordan = await add('Jordan', 'MANAGER', 2);
        const alex = await add('Alex', 'TENANT', 3);
        const contact = () => managerContact(organizationId, client);
        const nobody = { name: 'Morgan', email: 'morgan@own-details.test', phone: null };
        expect(await contact()).toEqual(nobody);

        const versions = () =>
          client.user.findMany({
            where: { organizationId },
            orderBy: { createdAt: 'asc' },
            select: { id: true, updatedAt: true },
          });
        const before = await versions();
        const company = async () =>
          (await client.organization.findUniqueOrThrow({ where: { id: organizationId } })).name;
        // The company bears Jordan's own name, so they have none.
        const own = { name: 'Jordan', company: '', phone: '' };
        expect(await ownDetails(jordan, client)).toEqual(own);
        await saveOwnDetails(jordan, { ...own, name: 'Jordan Mills' }, client);
        expect(await company()).toBe('Jordan Mills');

        const given = { name: 'Jordan Mills', company: 'Mills Homes', phone: '(512) 555-0123' };
        await saveOwnDetails(jordan, given, client);
        expect(await ownDetails(jordan, client)).toEqual(given);
        expect(await ownDetails(morgan, client)).toEqual({
          name: 'Morgan',
          company: 'Mills Homes',
          phone: '',
        });
        expect(await contact()).toEqual({
          name: 'Jordan Mills',
          email: 'jordan@own-details.test',
          phone: '(512) 555-0123',
        });
        // Not a manager, and not in this company.
        const forged = { name: 'Forged', company: 'Forged', phone: '(512) 555-0199' };
        await saveOwnDetails(alex, forged, client);
        await saveOwnDetails({ ...morgan, organizationId: 'other' }, forged, client);
        expect(await ownDetails(alex, client)).toBeNull();
        expect(await client.user.count({ where: { organizationId, name: 'Forged' } })).toBe(0);
        expect(await company()).toBe('Mills Homes');
        expect(await versions()).toEqual(before);

        await saveOwnDetails(jordan, own, client);
        expect(await contact()).toEqual(nobody);
      }));
  },
);

it('keeps no detail that is missing or too long', () => {
  const good = { name: 'Jordan', company: '', phone: '' };
  expect(detailErrors(good)).toBeNull();
  expect(detailErrors({ name: '', company: 'x'.repeat(121), phone: '12' })).toEqual({
    name: 'Enter your name.',
    company: 'Use no more than 120 characters.',
    phone: 'Enter a valid phone number.',
  });
  expect(Object.keys(detailErrors({ ...good, name: 'x'.repeat(101) })!)).toEqual(['name']);
});
