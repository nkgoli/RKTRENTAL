import { PrismaClient } from '@prisma/client';
import { test } from '@playwright/test';
import { createStorageAdapter } from '../../src/lib/storage/config';

const SAMPLE = 'seed-lease-maple-11';
const RENEWAL = 'e2e-sample-renewal';
const FILE = 'e2e-sample-renewal-file';
const DAY = 86_400_000;

const text = (date: Date) =>
  date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });

/**
 * The sample tenant's lease ends on a fixed day. After that day this renews it while the file's
 * tests run, so what a tenant can do during a lease stays covered. Either way the lease that counts
 * is close enough to its end to ask about renewal.
 */
export function keepSampleLeaseRunning() {
  const prisma = new PrismaClient();
  const current = { id: SAMPLE, term: '' };

  async function remove() {
    await prisma.document.deleteMany({ where: { id: FILE } });
    // Photos sent with a repair stay with the tenant.
    await prisma.document.updateMany({
      where: { leaseId: RENEWAL },
      data: { leaseId: SAMPLE },
    });
    await prisma.charge.deleteMany({ where: { leaseId: RENEWAL } });
    await prisma.lease.deleteMany({ where: { id: RENEWAL } });
  }

  test.beforeAll(async () => {
    await remove();
    const lease = await prisma.lease.findUniqueOrThrow({
      where: { id: SAMPLE },
      include: { tenants: true },
    });
    const today = Math.floor(Date.now() / DAY) * DAY;
    current.term = `${text(lease.startDate)} – ${text(lease.endDate)}`;
    if (lease.endDate.getTime() >= today) return;

    const { organizationId, unitId, monthlyRent, deposit, occupants } = lease;
    const startDate = new Date(lease.endDate.getTime() + DAY);
    const endDate = new Date(today + 41 * DAY);
    await prisma.lease.create({
      data: {
        id: RENEWAL,
        organizationId,
        unitId,
        startDate,
        endDate,
        monthlyRent,
        deposit,
        occupants,
        status: 'ACTIVE',
        eSignStatus: 'SIGNED',
        signedAt: lease.endDate,
      },
    });
    await prisma.leaseTenant.createMany({
      data: lease.tenants.map((tenant) => ({ ...tenant, leaseId: RENEWAL })),
    });
    const file = await prisma.document.findFirstOrThrow({
      where: { leaseId: SAMPLE, kind: 'LEASE' },
    });
    const storage = createStorageAdapter();
    const stored = await storage.get(file.storageKey);
    if (!stored) throw new Error(`${file.storageKey} is not in the storage this run uses.`);
    await storage.put(`e2e/${FILE}`, stored.body, file.mimeType);
    await prisma.document.create({
      data: { ...file, id: FILE, leaseId: RENEWAL, storageKey: `e2e/${FILE}` },
    });
    current.id = RENEWAL;
    current.term = `${text(startDate)} – ${text(endDate)}`;
  });

  test.afterAll(async () => {
    await remove();
    await prisma.$disconnect();
  });

  return current;
}
