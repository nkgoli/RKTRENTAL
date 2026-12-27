import type { UserRole } from '@prisma/client';
import { afterAll, describe, expect, it } from 'vitest';
import { detailErrors, ownDetails, saveOwnDetails } from '../../src/lib/auth/own-details';
import { connect } from '../../src/lib/db/connect';
import { managerContact } from '../../src/lib/tenant-portal/contact';
import { rolledBack } from './rolled-back';

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')(
  'what somebody on the team says about themselves (PostgreSQL)',
  () => {
    const client = connect();
    afterAll(() => client.$disconnect());

    it('is what tenants see, and changing it signs nobody out', () =>
      rolledBack(client, async (client) => {
        const { id: organizationId } = await client.organization.create({
          data: { name: 'Jordan' },
        });
        const add = async (name: string, role: UserRole, day: number) => {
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

    it('is a helper’s own name and phone, never what the company is called', () =>
      rolledBack(client, async (client) => {
        // They have the company's own name, which is still not theirs to change.
        const { id: organizationId } = await client.organization.create({
          data: { name: 'Harper' },
        });
        const { id: subjectId } = await client.user.create({
          data: {
            organizationId,
            name: 'Harper',
            role: 'HELPER',
            areas: ['REPAIRS'],
            email: 'harper@own-details.test',
          },
        });
        const harper = { subjectId, organizationId };
        const version = async () =>
          (await client.user.findUniqueOrThrow({ where: { id: subjectId } })).updatedAt;
        const before = await version();
        expect(await ownDetails(harper, client)).toEqual({
          name: 'Harper',
          company: 'Harper',
          phone: '',
        });
        const asked = { name: 'Harper Lane', company: 'Lane Homes', phone: '(512) 555-0177' };
        await saveOwnDetails(harper, asked, client);
        expect(await ownDetails(harper, client)).toEqual({ ...asked, company: 'Harper' });
        await saveOwnDetails(harper, { ...asked, company: '' }, client);
        expect(await ownDetails(harper, client)).toEqual({ ...asked, company: 'Harper' });
        expect(await version()).toEqual(before);
        // Tenants write to a manager, and to nobody else on the team.
        const contact = await managerContact(organizationId, client);
        expect(contact).toMatchObject({ email: null, phone: null });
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
