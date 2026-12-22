import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadTenantPayView } from '@/lib/tenant-pay/service';

const day = (value: string) => new Date(`${value}T00:00:00Z`);

/** Somebody who is paid up can pay the next rent early. It has to be the rent the lease asks for. */
describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('the next rent (PostgreSQL)', () => {
  const client = new PrismaClient();
  const organizationId = `next-rent-${randomUUID()}`;
  let propertyId = '';

  beforeAll(async () => {
    await client.organization.create({ data: { id: organizationId, name: 'Next rent' } });
    ({ id: propertyId } = await client.property.create({
      data: {
        organizationId,
        name: 'Maple Court',
        type: 'MULTI_UNIT',
        street: '1 Maple St',
        city: 'Austin',
        state: 'TX',
        postalCode: '78701',
      },
    }));
  });
  afterAll(async () => {
    await client.organization.delete({ where: { id: organizationId } });
    await client.$disconnect();
  });

  /** A tenant whose lease is paid up to `now`, and what the Pay page then asks them for. */
  async function next(
    lease: { startDate: string; endDate?: string; rentDueDay?: number },
    now: string,
  ) {
    const unit = await client.unit.create({
      data: { organizationId, propertyId, number: randomUUID().slice(0, 6), status: 'OCCUPIED' },
    });
    const tenant = await client.tenant.create({ data: { organizationId, name: 'Alex Rivera' } });
    const { id } = await client.lease.create({
      data: {
        organizationId,
        unitId: unit.id,
        startDate: day(lease.startDate),
        endDate: day(lease.endDate ?? '2027-12-31'),
        rentDueDay: lease.rentDueDay ?? 1,
        monthlyRent: '1850.00',
        deposit: '0',
        graceDays: 5,
        status: 'ACTIVE',
        tenants: { create: { tenantId: tenant.id, isPrimary: true } },
      },
    });
    // The first look posts this month's rent; it is then paid.
    await loadTenantPayView(organizationId, tenant.id, new Date(now), client);
    const posted = await client.charge.findMany({ where: { leaseId: id } });
    const thisMonth = posted.filter(({ dueDate }) => dueDate <= day(`${now.slice(0, 7)}-28`));
    if (thisMonth.length)
      await client.payment.create({
        data: {
          organizationId,
          leaseId: id,
          amount: '1850.00',
          status: 'SUCCEEDED',
          providerReference: `next-rent-${id}`,
          paidAt: new Date(now),
        },
      });
    const view = await loadTenantPayView(organizationId, tenant.id, new Date(now), client);
    const charges = await client.charge.findMany({ where: { leaseId: id } });
    return {
      due: view!.amountDue.dueDate?.toISOString().slice(0, 10) ?? null,
      cents: view!.amountDue.totalDueCents,
      charges: charges.length,
    };
  }

  it('is due on the day the lease says', async () => {
    const now = '2026-12-20T15:00:00Z';
    expect(await next({ startDate: '2026-01-01', rentDueDay: 15 }, now)).toEqual({
      due: '2027-01-15',
      cents: 185_000,
      charges: 2,
    });
    expect(await next({ startDate: '2026-01-01' }, now)).toMatchObject({ due: '2027-01-01' });
  });

  it('is not asked for before the lease starts', async () => {
    const now = '2026-12-20T15:00:00Z';
    const none = { due: null, cents: 0, charges: 0 };
    expect(await next({ startDate: '2027-02-01' }, now)).toEqual(none);
    // January is part of a month, which the lease charges for when it is set up.
    expect(await next({ startDate: '2027-01-15' }, now)).toEqual(none);
    expect(await next({ startDate: '2027-01-01' }, now)).toMatchObject({ due: '2027-01-01' });
  });

  it('is not asked for after the lease ends', async () => {
    const lease = { startDate: '2026-01-01', endDate: '2027-01-10' };
    const now = '2026-12-20T15:00:00Z';
    expect(await next({ ...lease, rentDueDay: 15 }, now)).toEqual({
      due: null,
      cents: 0,
      charges: 1,
    });
    expect(await next({ ...lease, rentDueDay: 5 }, now)).toMatchObject({ due: '2027-01-05' });
  });
});
