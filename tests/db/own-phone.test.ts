import { PrismaClient } from '@prisma/client';
import { afterAll, describe, expect, it } from 'vitest';
import { managerContact, ownPhone, saveOwnPhone } from '../../src/lib/tenant-portal/contact';
import { rolledBack } from './rolled-back';

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')(
  'the number tenants can call (PostgreSQL)',
  () => {
    const client = new PrismaClient();
    afterAll(() => client.$disconnect());

    it('is what a manager entered for themselves, and signs nobody out', () =>
      rolledBack(client, async (client) => {
        const { id: organizationId } = await client.organization.create({
          data: { name: 'Own phone' },
        });
        const add = async (name: string, role: 'MANAGER' | 'TENANT' | 'OWNER', day: number) => {
          const { id } = await client.user.create({
            data: {
              organizationId,
              name,
              role,
              email: `${name.toLowerCase()}@own-phone.test`,
              createdAt: new Date(Date.UTC(2026, 0, day)),
            },
          });
          return { subjectId: id, organizationId };
        };
        const morgan = await add('Morgan', 'MANAGER', 1);
        const jordan = await add('Jordan', 'MANAGER', 2);
        const alex = await add('Alex', 'TENANT', 3);
        const contact = () => managerContact(organizationId, client);
        const nobody = { name: 'Morgan', email: 'morgan@own-phone.test', phone: null };
        expect(await contact()).toEqual(nobody);

        const versions = () =>
          client.user.findMany({
            where: { organizationId },
            orderBy: { createdAt: 'asc' },
            select: { name: true, updatedAt: true },
          });
        const before = await versions();
        await saveOwnPhone(jordan, '(512) 555-0123', client);
        expect(await ownPhone(jordan, client)).toBe('(512) 555-0123');
        expect(await ownPhone(morgan, client)).toBeNull();
        expect(await contact()).toEqual({
          name: 'Jordan',
          email: 'jordan@own-phone.test',
          phone: '(512) 555-0123',
        });
        // Not a manager, and not in this company.
        await saveOwnPhone(alex, '(512) 555-0199', client);
        await saveOwnPhone({ ...morgan, organizationId: 'other' }, '(512) 555-0199', client);
        expect(
          await client.user.count({ where: { organizationId, phone: '(512) 555-0199' } }),
        ).toBe(0);
        expect(await versions()).toEqual(before);

        await saveOwnPhone(jordan, null, client);
        expect(await contact()).toEqual(nobody);
      }));
  },
);
