import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('provider persistence', () => {
  const prisma = new PrismaClient();
  const organizationId = `test-provider-${randomUUID()}`;
  afterAll(async () => {
    await prisma.organization.deleteMany({ where: { id: organizationId } });
    await prisma.$disconnect();
  });

  it('stores a webhook event once and ties it to a connected organization', async () => {
    await prisma.organization.create({ data: { id: organizationId, name: 'Provider test' } });
    await prisma.providerConnection.create({
      data: { organizationId, kind: 'PAYMENTS', provider: 'mock', status: 'CONNECTED' },
    });
    const event = {
      organizationId,
      provider: 'mock',
      externalEventId: `evt-${randomUUID()}`,
      eventType: 'payment.succeeded',
      payloadHash: 'a'.repeat(64),
    };
    await prisma.webhookEvent.create({ data: event });
    await expect(prisma.webhookEvent.create({ data: event })).rejects.toMatchObject({
      code: 'P2002',
    });
    expect(await prisma.webhookEvent.count({ where: { organizationId } })).toBe(1);
  });

  it('finds the sample portfolio with a year of rent behind it', async () => {
    const demo = 'seed-rocket-rental';
    expect(
      await prisma.property.count({
        where: { organizationId: demo, id: { startsWith: 'seed-property-' } },
      }),
    ).toBe(4);
    expect(
      await prisma.unit.count({
        where: { organizationId: demo, id: { startsWith: 'seed-unit-' } },
      }),
    ).toBe(45);
    expect(
      await prisma.lease.count({
        where: { organizationId: demo, id: { startsWith: 'seed-lease-' }, status: 'ACTIVE' },
      }),
    ).toBe(41);
    expect(
      await prisma.application.count({
        where: { organizationId: demo, id: { startsWith: 'seed-application-' } },
      }),
    ).toBe(4);
    // Twelve months of 41 leases, of which Alex's began a month later.
    const charges = await prisma.charge.findMany({
      where: { organizationId: demo, id: { startsWith: 'seed-charge-' }, kind: 'RENT' },
      select: { dueDate: true },
      orderBy: { dueDate: 'desc' },
    });
    expect(charges).toHaveLength(12 * 41 - 1);
    // Of the months before this one, three tenants still owe the last.
    expect(
      await prisma.payment.count({
        where: {
          organizationId: demo,
          id: { startsWith: 'seed-payment-' },
          paidAt: { lt: charges[0].dueDate },
        },
      }),
    ).toBe(11 * 41 - 1 - 3);
  });
});
