import type { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { loadTenantRepairs } from '../../src/app/(tenant)/repairs/data';
import { connect } from '../../src/lib/db/connect';
import { loadCollectionSeries } from '../../src/lib/returns/collected';
import { terminateLease } from '../../src/lib/leases/service';
import { propertiesDb } from '../../src/lib/properties/data';
import { MockPaymentsProvider } from '../../src/lib/providers/mock';
import { loadTenantPayView, payRent } from '../../src/lib/tenant-pay';
import { findTenantLeaseForPortal, loadTenantHome } from '../../src/lib/tenant-portal';
import { organizationTenants } from '../../src/lib/tenants/queries';
import { moveOutTenant } from '../../src/lib/tenants/service';
import { savedMethod } from './landlord';
import { rolledBack } from './rolled-back';

/** A renewal is a second active lease on the same home. Every page has to agree on which counts. */
describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('a renewed lease (PostgreSQL)', () => {
  const prisma = connect();
  afterAll(() => prisma.$disconnect());

  const DAY = 86_400_000;
  const now = new Date();
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const from = (days: number) => new Date(today.getTime() + days * DAY);

  /** Signed last year at $1,850 and renewed at $1,950, `since` days ago. */
  async function renewed(client: PrismaClient, since: number) {
    const organizationId = `renewed-${randomUUID()}`;
    await client.organization.create({ data: { id: organizationId, name: 'Renewals' } });
    const property = await client.property.create({
      data: {
        organizationId,
        name: 'Maple Court',
        type: 'MULTI_UNIT',
        street: '1 Maple St',
        city: 'Austin',
        state: 'TX',
        postalCode: '78701',
      },
    });
    const unit = await client.unit.create({
      data: { organizationId, propertyId: property.id, number: '4B', status: 'OCCUPIED' },
    });
    const tenant = await client.tenant.create({ data: { organizationId, name: 'Alex Rivera' } });
    const lease = async (startDate: Date, endDate: Date, monthlyRent: string) => {
      const { id } = await client.lease.create({
        data: {
          organizationId,
          unitId: unit.id,
          startDate,
          endDate,
          monthlyRent,
          deposit: '1850.00',
          status: 'ACTIVE',
          eSignStatus: 'SIGNED',
          signedAt: startDate,
        },
      });
      await client.leaseTenant.create({
        data: { organizationId, leaseId: id, tenantId: tenant.id, isPrimary: true },
      });
      return id;
    };
    return {
      organizationId,
      propertyId: property.id,
      unitId: unit.id,
      tenantId: tenant.id,
      scope: { role: 'TENANT' as const, organizationId, tenantId: tenant.id, subjectId: 'user' },
      last: await lease(from(-since - 365), from(-since - 1), '1850.00'),
      current: await lease(from(-since), from(-since + 364), '1950.00'),
    };
  }

  it('is what the tenant sees and pays, after anything still owed on the last one', async () => {
    await rolledBack(prisma, async (client) => {
      const { organizationId, tenantId, scope, last, current } = await renewed(client, 40);
      expect((await findTenantLeaseForPortal(scope, { client }))?.id).toBe(current);
      const lastRent = { organizationId, leaseId: last, amount: '1850.00', dueDate: from(-50) };
      await client.charge.create({ data: { ...lastRent, kind: 'RENT', description: 'Last rent' } });

      const pay = () => loadTenantPayView(organizationId, tenantId, now, client);
      const before = (await pay())!;
      expect(before.leaseId).toBe(last);
      expect(before.amountDue.totalDueCents).toBe(185_000);
      expect(before.alsoDueCents).toBe(195_000);

      const provider = new MockPaymentsProvider();
      await payRent(
        {
          organizationId,
          tenantId,
          leaseId: last,
          amountCents: before.amountDue.totalDueCents,
          paymentMethodId: await savedMethod(
            client,
            { organizationId, tenantId },
            { type: 'card' },
          ),
        },
        { client, provider, now },
      );
      const after = (await pay())!;
      expect(after.leaseId).toBe(current);
      expect(after.amountDue.totalDueCents).toBe(195_000);
      expect(after.alsoDueCents).toBe(0);
      expect(after.receipts).toHaveLength(1);
    });
  });

  it('keeps the repairs from before it, and nobody else’s', async () => {
    await rolledBack(prisma, async (client) => {
      const { organizationId, propertyId, unitId, scope } = await renewed(client, 40);
      const raised = (title: string, days: number) =>
        client.maintenanceRequest.create({
          data: { organizationId, propertyId, unitId, title, createdAt: from(days) },
        });
      await raised('Before they moved in', -500);
      await raised('Under the last lease', -90);
      await raised('Under this one', -10);
      const session = {
        ...scope,
        name: 'Alex Rivera',
        email: 'alex@example.test',
        authVersion: 0,
        issuedAt: 0,
        expiresAt: 0,
      };
      const view = (await loadTenantRepairs(session, client))!;
      expect(view.repairs.map(({ title }) => title)).toEqual([
        'Under this one',
        'Under the last lease',
      ]);
      expect(view.canReport).toBe(true);
      expect(view.leaseIds).toHaveLength(2);

      // Home shows the same ones, also when another tenant's request was never closed.
      const open = async () =>
        (await loadTenantHome(scope, now, client))!.repairs.open.map(({ title }) => title);
      const close = (title: string) =>
        client.maintenanceRequest.updateMany({
          where: { organizationId, title },
          data: { status: 'DONE' },
        });
      expect(await open()).toEqual(['Under this one', 'Under the last lease']);
      await close('Under this one');
      expect(await open()).toEqual(['Under the last lease']);
      await close('Under the last lease');
      expect(await open()).toEqual([]);
    });
  });

  it('counts one rent for the home and has nothing left to renew', async () => {
    await rolledBack(prisma, async (client) => {
      const { organizationId, propertyId, unitId, tenantId, current } = await renewed(client, -20);
      const properties = propertiesDb(organizationId, client);
      const { properties: listed } = await properties.listProperties();
      expect(listed[0].monthlyRent).toBe(1850);
      const property = (await properties.getProperty(propertyId))!;
      expect(property.stats.expiringLeases).toBe(0);
      expect(property.units[0]).toMatchObject({ rent: 1850, followed: true });
      const unit = (await properties.getUnit(propertyId, unitId))!;
      expect(unit.currentLease).toMatchObject({ monthlyRent: 1850, followed: true });
      const tenants = organizationTenants(organizationId, client);
      expect((await tenants.stats()).endingSoon).toBe(0);
      expect((await tenants.detail(tenantId))?.nextLease?.id).toBe(current);
    });
    await rolledBack(prisma, async (client) => {
      const { organizationId, propertyId, tenantId, current } = await renewed(client, 0);
      const property = (await propertiesDb(organizationId, client).getProperty(propertyId))!;
      expect(property.units[0]).toMatchObject({ rent: 1950, followed: false });
      const tenants = organizationTenants(organizationId, client);
      expect(await tenants.stats()).toMatchObject({ moveIns30: 0, endingSoon: 0 });
      expect(await tenants.detail(tenantId)).toMatchObject({
        currentLease: { id: current },
        nextLease: null,
      });
    });
  });

  it('ends with the lease before it when the tenant leaves, and both keep their signed dates', async () => {
    await rolledBack(prisma, async (client) => {
      const { organizationId, unitId, tenantId, last, current } = await renewed(client, 40);
      await moveOutTenant(organizationId, tenantId, current, client, today);
      const leases = await client.lease.findMany({
        where: { organizationId },
        orderBy: { startDate: 'asc' },
      });
      expect(leases).toMatchObject([
        { id: last, status: 'ENDED', endDate: from(-41), moveOutDate: null },
        { id: current, status: 'ENDED', endDate: from(324), moveOutDate: today },
      ]);
      const unit = await client.unit.findUniqueOrThrow({ where: { id: unitId } });
      expect(unit.status).toBe('VACANT');
      // No rent is expected in the months the signed term still had to run.
      const later = await loadCollectionSeries(organizationId, from(70), 6, client);
      expect(later.at(-1)?.dueCents).toBe(0);
    });
  });

  it('can be called off before it starts without ending the lease that still runs', async () => {
    await rolledBack(prisma, async (client) => {
      const { organizationId, unitId, last, current } = await renewed(client, -20);
      await terminateLease(organizationId, current, client, today);
      const running = await client.lease.findUniqueOrThrow({ where: { id: last } });
      expect(running.status).toBe('ACTIVE');
      const unit = await client.unit.findUniqueOrThrow({ where: { id: unitId } });
      expect(unit.status).toBe('OCCUPIED');
    });
  });
});
