import type { LeaseStatus } from '@prisma/client';
import { connect } from '../../src/lib/db/connect';
import { days } from '../support/sample-lease';
import { needsThrowawayDatabase } from '../throwaway-database';

/**
 * Synthetic Rent ledger history for the browser review: one property with two back-to-back ACTIVE
 * terms on one unit, an ended-only unit that still owes, and a terminated lease with only a
 * payment on record (credit). Everything lives under ids prefixed `ledger-review-`.
 */
export const db = connect();
export const organizationId = 'seed-rocket-rental';
export const propertyId = 'ledger-review-property';
export const unit = { terms: 'ledger-review-unit-terms', ended: 'ledger-review-unit-ended', credit: 'ledger-review-unit-credit' };
export const lease = {
  now: 'ledger-review-now',
  next: 'ledger-review-next',
  ended: 'ledger-review-ended',
  credit: 'ledger-review-credit',
};
/** Gale paid part of the last month. Pat left halfway through, with money still to get back. */
export const lastMonth = days.month(-12);
export const lastPaid = days.first(-18);

export async function prepareLedgerFixtures() {
  needsThrowawayDatabase();
  const ids = Object.values(lease);
  await db.payment.deleteMany({ where: { organizationId, leaseId: { in: ids } } });
  await db.charge.deleteMany({ where: { organizationId, leaseId: { in: ids } } });
  await db.leaseTenant.deleteMany({ where: { organizationId, leaseId: { in: ids } } });
  await db.lease.deleteMany({ where: { organizationId, id: { in: ids } } });
  await db.property.upsert({
    where: { id: propertyId },
    create: {
      id: propertyId,
      organizationId,
      name: 'Ledger Review Court',
      type: 'MULTI_UNIT',
      street: '1 Review Way',
      city: 'Austin',
      state: 'TX',
      postalCode: '78701',
    },
    update: {},
  });
  for (const [id, number] of [
    [unit.terms, 'Terms 1'],
    [unit.ended, 'Ended 2'],
    [unit.credit, 'Credit 3'],
  ])
    await db.unit.upsert({
      where: { id },
      create: { id, organizationId, propertyId, number },
      update: {},
    });
  const tenant = async (id: string, name: string) =>
    db.tenant.upsert({ where: { id }, create: { id, organizationId, name }, update: { name } });
  await tenant('ledger-review-tenant-sam', 'Sam Review');
  await tenant('ledger-review-tenant-gale', 'Gale Ended');
  await tenant('ledger-review-tenant-pat', 'Pat Credit');
  const make = async (
    id: string,
    unitId: string,
    status: LeaseStatus,
    startDate: Date,
    endDate: Date,
    rent: string,
    tenantId: string,
  ) => {
    await db.lease.create({
      data: {
        id,
        organizationId,
        unitId,
        status,
        eSignStatus: 'SIGNED',
        signedAt: startDate,
        startDate,
        endDate,
        monthlyRent: rent,
        deposit: '0',
        lateFee: '50',
        graceDays: 5,
      },
    });
    await db.leaseTenant.create({ data: { leaseId: id, tenantId, organizationId, isPrimary: true } });
  };
  // The current term and its already ACTIVE renewal; the renewal is newer, so it sorts first.
  const { first, last } = days;
  await make(lease.now, unit.terms, 'ACTIVE', first(-9), last(2), '1000.00', 'ledger-review-tenant-sam');
  await make(lease.next, unit.terms, 'ACTIVE', first(3), last(14), '1050.00', 'ledger-review-tenant-sam');
  await make(lease.ended, unit.ended, 'ENDED', first(-23), last(-12), '800.00', 'ledger-review-tenant-gale');
  await make(lease.credit, unit.credit, 'TERMINATED', first(-23), last(-18), '700.00', 'ledger-review-tenant-pat');
  await db.charge.create({
    data: {
      organizationId,
      leaseId: lease.ended,
      kind: 'RENT',
      amount: '800.00',
      dueDate: first(-12),
      description: `rent:${lease.ended}:${lastMonth}`,
    },
  });
  await db.payment.createMany({
    data: [
      {
        organizationId,
        leaseId: lease.ended,
        amount: '300.00',
        status: 'SUCCEEDED',
        paidAt: days.past(lastMonth, 3),
        providerReference: `manual:${lease.ended}:${lastMonth}`,
      },
      {
        organizationId,
        leaseId: lease.credit,
        amount: '100.00',
        status: 'SUCCEEDED',
        paidAt: lastPaid,
        providerReference: `manual:${lease.credit}:credit`,
      },
    ],
  });
}
