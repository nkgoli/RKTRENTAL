import { test } from '@playwright/test';
import { hashPassword } from '../../src/lib/auth/password';
import { connect } from '../../src/lib/db/connect';

export const email = 'maintenance-pages@example.test';
export const password = 'MaintenanceTest#2026';
export const propertyId = 'maintenance-pages-property';
export const unitId = 'maintenance-pages-unit';
export const vendorName = 'QA Repairs';
/** Lives in the unit, and signs in with the same password. */
export const tenant = {
  id: 'maintenance-pages-tenant',
  name: 'Quinn Tenant',
  email: 'maintenance-pages-tenant@example.test',
};

/** An organization of its own, so these tests can add and cancel requests without side effects. */
export function withMaintenanceAccount() {
  test.beforeAll(async () => {
    const prisma = connect();
    const organizationId = 'maintenance-pages-synthetic-20261019';
    await prisma.organization.upsert({
      where: { id: organizationId },
      update: {},
      create: { id: organizationId, name: 'Maintenance synthetic QA' },
    });
    await prisma.user.upsert({
      where: { id: 'maintenance-pages-manager' },
      update: {},
      create: {
        id: 'maintenance-pages-manager',
        organizationId,
        name: 'Maintenance QA',
        email,
        role: 'MANAGER',
        passwordHash: await hashPassword(password),
      },
    });
    await prisma.property.upsert({
      where: { id: propertyId },
      update: {},
      create: {
        id: propertyId,
        organizationId,
        name: 'QA Court',
        type: 'MULTI_UNIT',
        street: '1 Test Lane',
        city: 'Test',
        state: 'CA',
        postalCode: '90001',
      },
    });
    await prisma.unit.upsert({
      where: { id: unitId },
      update: {},
      create: { id: unitId, organizationId, propertyId, number: '4B' },
    });
    const vendorId = 'maintenance-pages-vendor';
    await prisma.vendor.upsert({
      where: { id: vendorId },
      update: {},
      create: { id: vendorId, organizationId, name: vendorName },
    });
    const { id, name, email: address } = tenant;
    await prisma.user.upsert({
      where: { id },
      update: {},
      create: {
        id,
        organizationId,
        name,
        email: address,
        role: 'TENANT',
        passwordHash: await hashPassword(password),
      },
    });
    await prisma.tenant.upsert({
      where: { id },
      update: {},
      create: { id, organizationId, name, email: address, userId: id },
    });
    const term = { startDate: new Date('2026-01-01'), endDate: new Date('2099-12-31') };
    await prisma.lease.upsert({
      where: { id: 'maintenance-pages-lease' },
      update: {},
      create: {
        id: 'maintenance-pages-lease',
        organizationId,
        unitId,
        ...term,
        monthlyRent: '1500',
        deposit: '0',
        status: 'ACTIVE',
        tenants: { create: { tenantId: id, isPrimary: true } },
      },
    });
    await prisma.$disconnect();
  });
}
