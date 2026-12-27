import type { Prisma, PrismaClient } from '@prisma/client';
import { afterAll, describe, expect, it } from 'vitest';
import { connect } from '@/lib/db/connect';
import { loadPayment, loadPaymentsOverview, runOwnerPayouts, setupKey } from '@/lib/ledger';
import { MockPaymentsProvider } from '@/lib/providers/mock';
import { organizationTenants } from '@/lib/tenants/queries';
import { rolledBack } from './rolled-back';

/** A month's rent roll: what is paid, what is open and who is late, seen on different days. */
const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('rent roll (PostgreSQL)', () => {
  const prisma = connect();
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

  it('offers the payment that came in last to be given back', async () => {
    await rolledBack(prisma, async (client) => {
      const { organizationId, leases, pay, read } = await roll(client);
      const last = async () => (await read('2026-12', '2026-12-22')).rows[0].lastPaymentId;
      expect(await last()).toBeNull();
      const { id: december } = await pay(0, '1850', '2026-12-04');
      expect(await last()).toBe(december);
      // Written down later, but it came in before.
      const { id: november } = await pay(0, '1850', '2026-11-03');
      expect(await last()).toBe(december);
      // What is on its way can't go back yet, and what is gone can't go back again.
      const { id: transfer } = await pay(0, '100', '2026-12-20');
      const set = (id: string, data: Prisma.PaymentUncheckedUpdateInput) =>
        client.payment.update({ where: { id }, data });
      await set(transfer, { status: 'PENDING', paidAt: null });
      expect(await last()).toBe(december);
      await set(december, { status: 'REFUNDED', refundedAt: d('2026-12-10') });
      expect(await last()).toBe(november);

      // What the form shows of it, and of the lease that it is on.
      const load = (organization: string, id: string) =>
        loadPayment(organization, id, d('2026-12-22'), client);
      expect(await load(organizationId, november)).toMatchObject({
        payment: { id: november, amountCents: 185_000, leftCents: 185_000, refunds: [] },
        lease: { id: leases[0].leaseId, balanceCents: 185_000, active: true },
      });
      expect(await load(organizationId, december)).toMatchObject({
        payment: { amountCents: 185_000, leftCents: 0, refunds: [{ amountCents: 185_000 }] },
      });
      await client.lease.update({ where: { id: leases[0].leaseId }, data: { status: 'ENDED' } });
      expect((await load(organizationId, november))!.lease.active).toBe(false);
      expect(await load(organizationId, 'gone')).toBeNull();
      expect(await load('somebody-else', november)).toBeNull();
    });
  });

  it('calls somebody late on the same day as People does', async () => {
    await rolledBack(prisma, async (client) => {
      const { organizationId, leases, pay, read } = await roll(client);
      const { id } = await client.tenant.create({ data: { organizationId, name: 'Alex Rivera' } });
      await client.leaseTenant.create({
        data: { organizationId, leaseId: leases[0].leaseId, tenantId: id, isPrimary: true },
      });
      const said = async (day: string) => {
        const { rows } = await read('2026-12', day);
        const people = organizationTenants(organizationId, client, d(day));
        const [person] = (await people.list()).rows;
        const late = await people.list({ status: 'late' });
        expect((await people.detail(id))!.status).toBe(person.status);
        expect(late.total).toBe(person.status === 'LATE' ? 1 : 0);
        return [rows[0].status, person.status, person.balanceCents];
      };
      expect(await said('2026-12-01')).toEqual(['LATE', 'LATE', 370000]);
      await pay(0, '1850', '2026-12-01');
      // December is owed, and has until the 6th.
      expect(await said('2026-12-02')).toEqual(['PENDING', 'CURRENT', 185000]);
      expect(await said('2026-12-06')).toEqual(['PENDING', 'CURRENT', 185000]);
      expect(await organizationTenants(organizationId, client, d('2026-12-06')).stats()).toEqual(
        expect.objectContaining({ outstandingCents: 185000, owingTenants: 1 }),
      );
      expect(await said('2026-12-07')).toEqual(['LATE', 'LATE', 185000]);
      const { id: transfer } = await pay(0, '1850', '2026-12-08');
      const settle = (status: 'PENDING' | 'SUCCEEDED') =>
        client.payment.update({ where: { id: transfer }, data: { status } });
      await settle('PENDING');
      expect(await said('2026-12-08')).toEqual(['PENDING', 'CURRENT', 185000]);
      await settle('SUCCEEDED');
      expect(await said('2026-12-10')).toEqual(['PAID', 'CURRENT', 0]);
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

  /** A lease of its own: rent on the day given, no charges yet. */
  async function one(client: PrismaClient, from: string, to: string, rentDueDay = 1) {
    const { organizationId, leases, read } = await roll(client);
    const { leaseId } = leases[0];
    await client.charge.deleteMany({ where: { leaseId } });
    await client.lease.update({
      where: { id: leaseId },
      data: { startDate: d(from), endDate: d(to), rentDueDay },
    });
    const charge = (kind: 'RENT' | 'DEPOSIT', amount: string, due: string, description: string) =>
      client.charge.create({
        data: { organizationId, leaseId, kind, amount, dueDate: d(due), description },
      });
    const pay = (amount: string, day: string) =>
      client.payment.create({
        data: { organizationId, leaseId, amount, status: 'SUCCEEDED', paidAt: d(day) },
      });
    return { leaseId, charge, pay, read };
  }

  it('lists the part month a tenant moves in, with the money due that day', async () => {
    await rolledBack(prisma, async (client) => {
      const { leaseId, charge, pay, read } = await one(client, '2026-12-15', '2027-12-14');
      await charge('RENT', '1014.52', '2026-12-15', `prorated:${leaseId}:2026-12-15`);
      await charge('DEPOSIT', '1850', '2026-12-15', setupKey('deposit', leaseId));
      // Before the day it can be paid, but is not owed.
      expect(await read('2026-12', '2026-12-10')).toMatchObject({
        rows: [{ status: 'PENDING', rentCents: 101452, outstandingCents: 0 }],
        rentDueCents: 101452,
        openCount: 0,
      });
      expect(await read('2026-12', '2026-12-16')).toMatchObject({
        rows: [{ status: 'PENDING', outstandingCents: 286452 }],
        rentPaidCents: 0,
        openCount: 1,
        lateCount: 0,
      });
      expect(await read('2026-12', '2026-12-22')).toMatchObject({
        rows: [{ status: 'LATE' }],
        // The deposit is open, but it is not late rent.
        lateCents: 101452,
      });
      expect((await read('2027-01', '2026-12-22')).rows).toEqual([]);
      await pay('2864.52', '2026-12-22');
      expect(await read('2026-12', '2026-12-22')).toMatchObject({
        rows: [{ status: 'PAID', outstandingCents: 0 }],
        rentPaidCents: 101452,
        openCount: 0,
      });
    });
  });

  it('adds the days before the first due day to the rent of the same month', async () => {
    await rolledBack(prisma, async (client) => {
      const { leaseId, charge, pay, read } = await one(client, '2026-12-03', '2027-12-02', 15);
      await charge('RENT', '740', '2026-12-03', `prorated:${leaseId}:2026-12-03`);
      await charge('RENT', '1850', '2026-12-15', `rent:${leaseId}:2026-12`);
      await pay('740', '2026-12-03');
      expect(await read('2026-12', '2026-12-10')).toMatchObject({
        rows: [{ status: 'PENDING', rentCents: 259000 }],
        rentDueCents: 259000,
        rentPaidCents: 74000,
      });
      await pay('1850', '2026-12-15');
      expect(await read('2026-12', '2026-12-22')).toMatchObject({
        rows: [{ status: 'PAID' }],
        rentPaidCents: 259000,
      });
    });
  });

  it('lists a deposit without rent until it is paid, also in the month ahead', async () => {
    await rolledBack(prisma, async (client) => {
      const { leaseId, charge, pay, read } = await one(client, '2026-12-15', '2027-12-14');
      await charge('DEPOSIT', '1850', '2026-12-15', setupKey('deposit', leaseId));
      for (const day of ['2026-11-20', '2026-12-10', '2026-12-22'])
        expect(await read('2026-12', day)).toMatchObject({
          rows: [{ status: 'PENDING', rentCents: 0 }],
          rentDueCents: 0,
          lateCount: 0,
        });
      await pay('1850', '2026-12-22');
      expect((await read('2026-12', '2026-12-22')).rows).toEqual([]);
    });
  });

  it('keeps last month’s open rent in the part month a lease ends in', async () => {
    await rolledBack(prisma, async (client) => {
      const { leaseId, charge, pay, read } = await one(client, '2025-12-11', '2026-12-10', 15);
      await charge('RENT', '1850', '2026-11-15', `rent:${leaseId}:2026-11`);
      expect(await read('2026-12', '2026-12-05')).toMatchObject({
        rows: [{ status: 'LATE', rentCents: 0, outstandingCents: 185000 }],
        rentDueCents: 0,
        lateCents: 185000,
      });
      await pay('1850', '2026-12-05');
      expect((await read('2026-12', '2026-12-05')).rows).toEqual([]);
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
