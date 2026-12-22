import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { afterAll, describe, expect, it } from 'vitest';
import { loadPaymentsOverview, runOwnerPayouts } from '@/lib/ledger';
import { MockPaymentsProvider } from '@/lib/providers/mock';
import { rolledBack } from './rolled-back';

/** A month's rent roll: what is paid, what is open and who is late, seen on different days. */
const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('rent roll (PostgreSQL)', () => {
  const prisma = new PrismaClient();
  afterAll(() => prisma.$disconnect());

  /** One home per lease: rent on the 1st, five days of grace, charged for November and December. */
  async function roll(client: PrismaClient, count = 1) {
    const { id: organizationId } = await client.organization.create({
      data: { name: 'Rent roll' },
    });
    const leases: { leaseId: string; propertyId: string }[] = [];
    for (let i = 0; i < count; i++) {
      const property = await client.property.create({
        data: {
          organizationId,
          name: `Home ${i + 1}`,
          type: 'SINGLE_UNIT',
          street: `${i + 1} Main`,
          city: 'Austin',
          state: 'TX',
          postalCode: '78701',
        },
      });
      const unit = await client.unit.create({
        data: { organizationId, propertyId: property.id, number: '1', isImplicit: true },
      });
      const lease = await client.lease.create({
        data: {
          organizationId,
          unitId: unit.id,
          startDate: d('2026-11-01'),
          endDate: d('2027-10-31'),
          monthlyRent: '1850',
          deposit: '1850',
          lateFee: '75',
          graceDays: 5,
          status: 'ACTIVE',
        },
      });
      for (const month of ['2026-11', '2026-12'])
        await client.charge.create({
          data: {
            organizationId,
            leaseId: lease.id,
            kind: 'RENT',
            amount: '1850',
            dueDate: d(`${month}-01`),
            description: `rent:${lease.id}:${month}`,
          },
        });
      leases.push({ leaseId: lease.id, propertyId: property.id });
    }
    const pay = (index: number, amount: string, day: string) =>
      client.payment.create({
        data: {
          organizationId,
          leaseId: leases[index].leaseId,
          amount,
          status: 'SUCCEEDED',
          paidAt: d(day),
        },
      });
    const read = (month: string, day: string) =>
      loadPaymentsOverview(organizationId, month, d(day), client);
    return { organizationId, leases, pay, read, client };
  }

  it('keeps a lease late in the days of grace of a new month while the last one is open', async () => {
    await rolledBack(prisma, async (client) => {
      const { read, pay } = await roll(client);
      expect(await read('2026-12', '2026-12-03')).toMatchObject({
        rows: [{ status: 'LATE', outstandingCents: 370000 }],
        rentPaidCents: 0,
        outstandingCents: 370000,
        lateCount: 1,
        // December is not late yet; from the 7th it is.
        lateCents: 185000,
      });
      expect(await read('2026-12', '2026-12-07')).toMatchObject({ lateCents: 370000 });
      await pay(0, '1850', '2026-12-04');
      expect(await read('2026-12', '2026-12-05')).toMatchObject({
        rows: [{ status: 'PENDING' }],
        lateCount: 0,
        lateCents: 0,
        outstandingCents: 185000,
      });
    });
  });

  it('counts rent for the month it is for, not for the day it came in', async () => {
    await rolledBack(prisma, async (client) => {
      const { read, pay } = await roll(client);
      // Both months were paid in November.
      await pay(0, '1850', '2026-11-01');
      await pay(0, '1850', '2026-11-29');
      for (const month of ['2026-11', '2026-12'])
        expect(await read(month, '2026-12-22')).toMatchObject({
          rows: [{ status: 'PAID' }],
          rentDueCents: 185000,
          rentPaidCents: 185000,
          openCount: 0,
        });
    });
    await rolledBack(prisma, async (client) => {
      const { read, pay } = await roll(client);
      // November's rent came in December, so December itself is still open.
      await pay(0, '1850', '2026-12-10');
      expect(await read('2026-12', '2026-12-22')).toMatchObject({
        rows: [{ status: 'LATE' }],
        rentPaidCents: 0,
        openCount: 1,
        lateCents: 185000,
      });
    });
  });

  it('shows a month that is over with what is still open from it, not what came due since', async () => {
    await rolledBack(prisma, async (client) => {
      const { read, pay } = await roll(client);
      await pay(0, '1850', '2026-11-02');
      expect(await read('2026-11', '2026-12-22')).toMatchObject({
        rows: [{ status: 'PAID', outstandingCents: 0 }],
        outstandingCents: 0,
        openCount: 0,
        lateCount: 0,
      });
      expect(await read('2026-12', '2026-12-22')).toMatchObject({
        outstandingCents: 185000,
        openCount: 1,
        lateCount: 1,
      });
    });
  });

  it('counts late rent with autopay on, because nothing came in', async () => {
    await rolledBack(prisma, async (client) => {
      const { organizationId, leases, read } = await roll(client);
      const user = await client.user.create({
        data: { organizationId, role: 'TENANT', name: 'Sam', email: 'sam.roll@example.com' },
      });
      const tenant = await client.tenant.create({
        data: { organizationId, name: 'Sam', email: 'sam.roll@example.com', userId: user.id },
      });
      const method = await client.paymentMethod.create({
        data: {
          organizationId,
          tenantId: tenant.id,
          provider: 'mock',
          providerToken: randomUUID(),
          type: 'ach',
        },
      });
      await client.autopaySetting.create({
        data: {
          organizationId,
          leaseId: leases[0].leaseId,
          tenantId: tenant.id,
          paymentMethodId: method.id,
          enabled: true,
        },
      });
      expect(await read('2026-12', '2026-12-22')).toMatchObject({
        rows: [{ status: 'LATE' }],
        lateCount: 1,
        lateCents: 370000,
      });
    });
  });

  it('pays out one property when only that one was confirmed', async () => {
    await rolledBack(prisma, async (client) => {
      const { organizationId, leases, pay } = await roll(client, 2);
      await pay(0, '1850', '2026-12-01');
      await pay(1, '1850', '2026-12-01');
      const options = { client, provider: new MockPaymentsProvider() };
      const one = { ...options, propertyId: leases[1].propertyId };
      expect(await runOwnerPayouts(organizationId, '2026-12', one)).toEqual({
        sent: 1,
        totalCents: 185000,
      });
      expect(await client.payout.findMany({ where: { organizationId } })).toMatchObject([
        { propertyId: leases[1].propertyId },
      ]);
      expect(await runOwnerPayouts(organizationId, '2026-12', options)).toEqual({
        sent: 1,
        totalCents: 185000,
      });
    });
  });
});
