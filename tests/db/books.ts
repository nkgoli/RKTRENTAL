import type { PrismaClient } from '@prisma/client';
import type { PaymentInput } from '@/lib/ledger/payment-input';
import { leaseLedger } from '@/lib/ledger/property-ledger';
import { recordReceived } from '@/lib/ledger/received';
import { homeLeases } from '@/lib/ledger/store';
import { d } from './landlord';
import { notesOn } from './notes';

/** The books of a manager who writes down what comes in outside the app. */

export const now = new Date('2026-12-22T15:00:00.000Z');

export const check: PaymentInput = {
  amountCents: 185_000,
  paidAt: d('2026-12-03'),
  paidWith: 'CHECK',
  checkNumber: '1042',
  note: 'Dropped off',
};

export const idOf = (saved: object) => (saved as { paymentId: string }).paymentId;

/** A home let to Dana since March; its rent is on the ledger from November on. */
export async function openBooks(client: PrismaClient) {
  const { id: organizationId } = await client.organization.create({ data: { name: 'Received' } });
  const property = await client.property.create({
    data: {
      organizationId,
      name: 'Maple Court',
      type: 'MULTI_UNIT',
      street: '1 Main',
      city: 'Austin',
      state: 'TX',
      postalCode: '78701',
    },
  });
  const let_ = async (number: string, name: string, change: object = {}) => {
    const unit = await client.unit.upsert({
      where: { propertyId_number: { propertyId: property.id, number } },
      update: {},
      create: { organizationId, propertyId: property.id, number },
    });
    const tenant = await client.tenant.create({ data: { organizationId, name } });
    return client.lease.create({
      data: {
        organizationId,
        unitId: unit.id,
        startDate: d('2026-03-01'),
        endDate: d('2027-02-28'),
        monthlyRent: '1850',
        deposit: '0',
        graceDays: 5,
        status: 'ACTIVE',
        tenants: { create: { tenantId: tenant.id, isPrimary: true } },
        ...change,
      },
    });
  };
  const lease = await let_('4B', 'Dana Ortiz');
  const charge = (leaseId: string, month: string) =>
    client.charge.create({
      data: {
        organizationId,
        leaseId,
        kind: 'RENT',
        amount: '1850',
        dueDate: d(`${month}-01`),
        description: `rent:${leaseId}:${month}`,
      },
    });
  for (const month of ['2026-11', '2026-12']) await charge(lease.id, month);
  const options = { client, now };
  const manager = { organizationId, name: 'Jordan Mills' };
  const record = (
    change: Partial<PaymentInput> & { addsFrom?: string } = {},
    key = 'key-1',
    leaseId = lease.id,
  ) => recordReceived(organizationId, { leaseId, key }, { ...check, ...change }, options);
  /** Who did what, as the leases tell it. */
  const events = async (leaseId?: string) =>
    (await notesOn(client, { organizationId, leaseId })).map(({ actorName, message }) => [
      actorName,
      message,
    ]);
  const rent = async () =>
    (
      await client.charge.findMany({
        where: { organizationId, kind: 'RENT' },
        orderBy: { dueDate: 'asc' },
      })
    ).map(({ dueDate }) => dueDate.toISOString().slice(0, 7));
  /** What a lease owes by now. */
  const owes = async (leaseId = lease.id, asOf = now) => {
    const row = await client.lease.findUniqueOrThrow({
      where: { id: leaseId },
      include: { charges: true, payments: true, unit: { select: { leases: homeLeases } } },
    });
    return leaseLedger(row, asOf).balanceCents;
  };
  return {
    organizationId,
    property,
    lease,
    let_,
    charge,
    options,
    manager,
    record,
    events,
    rent,
    owes,
  };
}
