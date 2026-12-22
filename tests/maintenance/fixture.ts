import { PrismaClient } from '@prisma/client';
import { test } from '@playwright/test';
import { hashPassword } from '../../src/lib/auth/password';

export const email = 'maintenance-pages@example.test';
export const password = 'MaintenanceTest#2026';
export const propertyId = 'maintenance-pages-property';
export const unitId = 'maintenance-pages-unit';
export const vendorId = 'maintenance-pages-vendor';

/** An organization of its own, so these tests can add and cancel requests without side effects. */
export function withMaintenanceAccount() {
  test.beforeAll(async () => {
    const prisma = new PrismaClient();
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
    await prisma.vendor.upsert({
      where: { id: vendorId },
      update: {},
      create: { id: vendorId, organizationId, name: 'QA Repairs' },
    });
    await prisma.$disconnect();
  });
}
