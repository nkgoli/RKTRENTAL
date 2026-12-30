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
        const plain = { address: null, logo: null, isCompany: false };
        const nobody = { ...plain, name: 'Morgan', email: 'morgan@own-details.test', phone: null };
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
        // The company bears Jordan's own name, so they have none. It goes on bearing it.
        const own = { name: 'Jordan', phone: '' };
        expect(await ownDetails(jordan, client)).toEqual({ ...own, company: '', isCalled: true });
        await saveOwnDetails(morgan, { name: 'Morgan', phone: '' }, client);
        expect(await company()).toBe('Jordan');
        await saveOwnDetails(jordan, { ...own, name: 'Jordan Mills' }, client);
        expect(await company()).toBe('Jordan Mills');

        // One with a name of its own keeps it, whatever its manager is called.
        const called = (name: string) =>
          client.organization.update({ where: { id: organizationId }, data: { name } });
        await called('Mills Homes');
        const given = { name: 'Jordan C. Mills', phone: '(512) 555-0123' };
        await saveOwnDetails(jordan, given, client);
        expect(await company()).toBe('Mills Homes');
        const theirs = { company: 'Mills Homes', isCalled: true };
        expect(await ownDetails(jordan, client)).toEqual({ ...given, ...theirs });
        expect(await ownDetails(morgan, client)).toEqual({ name: 'Morgan', phone: '', ...theirs });
        expect(await contact()).toEqual({
          ...plain,
          name: 'Jordan C. Mills',
          email: 'jordan@own-details.test',
          phone: '(512) 555-0123',
        });
        // Not a manager, and not in this company.
        const forged = { name: 'Forged', phone: '(512) 555-0199' };
        await saveOwnDetails(alex, forged, client);
        await saveOwnDetails({ ...morgan, organizationId: 'other' }, forged, client);
        expect(await ownDetails(alex, client)).toBeNull();
        expect(await client.user.count({ where: { organizationId, name: 'Forged' } })).toBe(0);
        expect(await company()).toBe('Mills Homes');
        expect(await versions()).toEqual(before);

        await saveOwnDetails(jordan, own, client);
        expect(await contact()).toEqual(nobody);
      }));

    it('gives tenants the company once it says how to reach it, and a manager for the rest', () =>
      rolledBack(client, async (client) => {
        const { id: organizationId } = await client.organization.create({
          data: {
            name: 'Mills Homes',
            address: '2100 Barton Springs Road\nAustin, TX 78704',
            users: {
              create: {
                name: 'Jordan Mills',
                role: 'MANAGER',
                email: 'jordan@own-details.test',
                phone: '(512) 555-0123',
              },
            },
          },
          include: { users: true },
        });
        const { id: subjectId } = await client.user.findFirstOrThrow({ where: { organizationId } });
        const isCalled = async () =>
          (await ownDetails({ subjectId, organizationId }, client))!.isCalled;
        const known = {
          name: 'Mills Homes',
          address: '2100 Barton Springs Road\nAustin, TX 78704',
          phone: '(512) 555-0123',
          email: 'jordan@own-details.test',
          logo: null,
          isCompany: true,
        };
        expect(await managerContact(organizationId, client)).toEqual(known);
        expect(await isCalled()).toBe(true);

        const own = { phone: '(512) 555-0188', email: 'office@own-details.test' };
        await client.organization.update({ where: { id: organizationId }, data: own });
        expect(await managerContact(organizationId, client)).toEqual({ ...known, ...own });
        // Nobody is given the manager's own number then.
        expect(await isCalled()).toBe(false);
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
        const theirs = { company: 'Harper', isCalled: false };
        expect(await ownDetails(harper, client)).toEqual({ name: 'Harper', phone: '', ...theirs });
        const asked = { name: 'Harper Lane', phone: '(512) 555-0177' };
        await saveOwnDetails(harper, asked, client);
        expect(await ownDetails(harper, client)).toEqual({ ...asked, ...theirs });
        expect(await version()).toEqual(before);
        // Tenants write to a manager, and to nobody else on the team.
        const contact = await managerContact(organizationId, client);
        expect(contact).toMatchObject({ email: null, phone: null });
      }));
  },
);

it('keeps no detail that is missing or too long', () => {
  const good = { name: 'Jordan', phone: '' };
  expect(detailErrors(good)).toBeNull();
  expect(detailErrors({ name: '', phone: '12' })).toEqual({
    name: 'Enter your name.',
    phone: 'Enter a valid phone number.',
  });
  expect(Object.keys(detailErrors({ ...good, name: 'x'.repeat(101) })!)).toEqual(['name']);
});
