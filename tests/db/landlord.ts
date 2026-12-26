import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import { ensureRentCharges } from '@/lib/ledger';
import { changePaymentSettings } from '@/lib/payments/settings';

export const d = (day: string) => new Date(`${day}T00:00:00.000Z`);

/** Something that a tenant saved to pay with, at the test provider. */
export const savedMethod = async (
  client: PrismaClient,
  { organizationId, tenantId }: { organizationId: string; tenantId: string },
  data: Partial<Prisma.PaymentMethodUncheckedCreateInput> = {},
) =>
  (
    await client.paymentMethod.create({
      data: {
        organizationId,
        tenantId,
        provider: 'mock',
        providerToken: `pm_${randomUUID()}`,
        type: 'ach',
        ...(data.type === 'card' && { funding: 'credit' }),
        ...data,
      },
    })
  ).id;

/**
 * A landlord with as many homes, tenants and leases as a test asks for, whose tenants pay the fee of a
 * credit card. `now` is when rent is posted.
 */
export async function createLandlord(client: PrismaClient, now: Date) {
  const organizationId = `monthly-${randomUUID()}`;
  await client.organization.create({ data: { id: organizationId, name: 'Monthly' } });
  await changePaymentSettings(organizationId, { passProcessingFees: true }, client);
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
  // Always a number: one that begins with letters goes by its name alone.
  let homes = 100;
  const home = async () =>
    (
      await client.unit.create({
        data: {
          organizationId,
          propertyId: property.id,
          number: String((homes += 1)),
          status: 'OCCUPIED',
        },
      })
    ).id;
  const tenant = async (name = 'Alex Rivera') =>
    (await client.tenant.create({ data: { organizationId, name } })).id;
  /** One year at $1,850 that was over at the end of August, and goes on. */
  const lease = async (
    data: Partial<Prisma.LeaseUncheckedCreateInput> & { tenantId?: string } = {},
  ) => {
    const { tenantId = await tenant(), ...over } = data;
    const unitId = over.unitId ?? (await home());
    const row = await client.lease.create({
      data: {
        organizationId,
        startDate: d('2025-09-01'),
        endDate: d('2026-08-31'),
        term: 'FIXED_THEN_MONTHLY',
        monthlyRent: '1850.00',
        deposit: '0',
        lateFee: '75.00',
        graceDays: 5,
        status: 'ACTIVE',
        eSignStatus: 'SIGNED',
        ...over,
        unitId,
      },
    });
    await client.leaseTenant.create({
      data: { organizationId, leaseId: row.id, tenantId, isPrimary: true },
    });
    return { id: row.id, unitId, tenantId };
  };
  const pay = (leaseId: string, amount: string, at: string, status = 'SUCCEEDED') =>
    client.payment.create({
      data: {
        organizationId,
        leaseId,
        amount,
        status: status as 'SUCCEEDED' | 'PENDING',
        paidAt: d(at),
        createdAt: d(at),
      },
    });
  const method = (tenantId: string, type = 'ach', token?: string) =>
    savedMethod(
      client,
      { organizationId, tenantId },
      { type, ...(token && { providerToken: token }) },
    );
  const rent = async (leaseId: string) =>
    (
      await client.charge.findMany({
        where: { leaseId, kind: 'RENT' },
        orderBy: { dueDate: 'asc' },
      })
    ).map(({ dueDate }) => dueDate.toISOString().slice(0, 10));
  const post = (at = now) => ensureRentCharges(organizationId, at, client);
  return { organizationId, home, tenant, lease, pay, method, rent, post };
}
