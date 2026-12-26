import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { hashPassword } from '../../src/lib/auth/password';
import { addMonths, monthKey } from '../../src/lib/ledger/core';
import { createLandlord, d } from '../db/landlord';

export const PASSWORD = 'MorganDemo#2026';

/**
 * A landlord of their own, whatever day it is: Maple Court has a home that is paid (2A), one that owes
 * last month's rent and this month's (2B), one whose lease is over at the end of this month (1A), and
 * one without tenants (1B).
 */
export async function office(client: PrismaClient) {
  const now = new Date();
  const { organizationId, tenant, lease, pay } = await createLandlord(client, now);
  const { id: propertyId } = await client.property.findFirstOrThrow({ where: { organizationId } });
  const email = `morgan-${randomUUID()}@example.test`;
  await client.user.create({
    data: {
      organizationId,
      role: 'MANAGER',
      name: 'Morgan Manager',
      email,
      passwordHash: await hashPassword(PASSWORD),
    },
  });
  const first = (away: number) => `${addMonths(monthKey(now), away)}-01`;
  const unit = async (number: string, status: 'OCCUPIED' | 'VACANT') =>
    (
      await client.unit.create({
        data: { organizationId, propertyId, number, status, listedRent: '1900.00' },
      })
    ).id;
  /** Lives there for the fifth month, until the end of the month before `until`. */
  const rented = async (number: string, name: string, until: number, unpaid = 0) => {
    const tenantId = await tenant(name);
    await client.tenant.update({
      where: { id: tenantId },
      data: { email: `${name.split(' ')[0].toLowerCase()}@example.test`, phone: '(512) 555-0142' },
    });
    const home = await lease({
      unitId: await unit(number, 'OCCUPIED'),
      tenantId,
      startDate: d(first(-4)),
      endDate: new Date(d(first(until)).getTime() - 86_400_000),
      term: 'FIXED',
    });
    for (let away = -4; away <= -unpaid; away++) await pay(home.id, '1850.00', first(away));
    return home;
  };
  return {
    organizationId,
    propertyId,
    email,
    tenant,
    lease,
    ending: await rented('1A', 'Kim Lee', 1),
    vacant: await unit('1B', 'VACANT'),
    paid: await rented('2A', 'Alex Rivera', 8),
    late: await rented('2B', 'Dana Das', 8, 2),
  };
}
