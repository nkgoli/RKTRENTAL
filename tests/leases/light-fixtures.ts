import type { LeaseStatus, ESignStatus } from '@prisma/client';
import { connect } from '../../src/lib/db/connect';
import { days } from '../support/sample-lease';
import { needsThrowawayDatabase } from '../throwaway-database';

export const db = connect();
export const organizationId = 'seed-rocket-rental';
export const propertyId = 'seed-property-maple';
export const fixtureId = (state: string) => `light-detail-${state}`;
/** Leases that have run for a year and go on for almost another. */
export const term = { startDate: days.first(-12), endDate: days.last(11) };
const signedAt = days.before(term.startDate, 13);

export async function prepareLightFixtures() {
  needsThrowawayDatabase();
  for (const [key, status, signature] of [
    ['active', 'ACTIVE', 'SIGNED'],
    ['draft', 'DRAFT', 'NOT_SENT'],
    ['ended', 'ENDED', 'NOT_SENT'],
    ['pending', 'ACTIVE', 'PARTIALLY_SIGNED'],
    ['terminate', 'ACTIVE', 'NOT_SENT'],
  ] as [string, LeaseStatus, ESignStatus][]) {
    const id = fixtureId(key);
    const unitId = `${id}-unit`;
    await db.unit.upsert({
      where: { id: unitId },
      create: {
        id: unitId,
        organizationId,
        propertyId,
        number: `Review ${key}`,
        status: status === 'ACTIVE' ? 'OCCUPIED' : 'VACANT',
      },
      update: { status: status === 'ACTIVE' ? 'OCCUPIED' : 'VACANT' },
    });
    const values = {
      status,
      eSignStatus: signature,
      ...term,
      monthlyRent: '1850',
      deposit: '1850',
      lateFee: '75',
      graceDays: 5,
      noticeGivenAt: null,
      moveOutDate: null,
      signedAt: signature === 'SIGNED' ? signedAt : null,
    };
    await db.lease.upsert({
      where: { id },
      // The signed fixture is created unsigned so its snapshot can be written before signing.
      create: {
        id,
        organizationId,
        unitId,
        ...values,
        ...(key === 'active' ? { eSignStatus: 'NOT_SENT' as const, signedAt: null } : {}),
      },
      update:
        key === 'active' ? { ...values, eSignStatus: undefined, signedAt: undefined } : values,
    });
    await db.leaseEvent.deleteMany({ where: { leaseId: id, organizationId } });
    await db.leaseTenant.deleteMany({ where: { leaseId: id, organizationId } });
    await db.document.deleteMany({ where: { leaseId: id, organizationId } });
    if (key === 'active' || key === 'pending') {
      for (const [index, name] of [
        'Review signed tenant',
        'Review awaiting tenant',
        'Review declined tenant',
      ].entries()) {
        if (key === 'active' && index > 0) break;
        const tenantId = `${id}-tenant-${index}`;
        await db.tenant.upsert({
          where: { id: tenantId },
          create: {
            id: tenantId,
            organizationId,
            name,
            email: `${'long-contact-address-'.repeat(6)}${index}@example.com`,
          },
          update: {},
        });
        await db.leaseTenant.create({
          data: { leaseId: id, tenantId, organizationId, isPrimary: index === 0 },
        });
        await db.leaseEvent.create({
          data: {
            leaseId: id,
            tenantId,
            organizationId,
            kind: index === 0 ? 'SIGNED' : index === 1 ? 'SENT' : 'DECLINED',
            createdAt: signedAt,
          },
        });
      }
    }
    // Signed terms are immutable once signed, so the snapshot is written only on first creation.
    if (key === 'active' && !(await db.lease.findUnique({ where: { id } }))?.termsSnapshot) {
      await db.lease.update({
        where: { id },
        data: {
          templateVersion: 2,
          termsSnapshot: {
            template: { name: 'Review signed agreement' },
            items: [
              {
                id: 'signed-clause',
                section: 'CLAUSE',
                title: 'Immutable signed terms',
                body:
                  'The signed deposit is $1,850. ' +
                  'LongSignedWording'.repeat(35) +
                  ' {{monthly_rent}}',
              },
            ],
          },
        },
      });
    }
    if (key === 'active')
      await db.lease.update({
        where: { id },
        data: { eSignStatus: 'SIGNED', signedAt },
      });
  }
  await db.lease.upsert({
    where: { id: fixtureId('blocked') },
    create: {
      id: fixtureId('blocked'),
      organizationId,
      unitId: `${fixtureId('active')}-unit`,
      status: 'DRAFT',
      ...term,
      monthlyRent: '1850',
      deposit: '1850',
    },
    update: { status: 'DRAFT' },
  });
}

if (process.argv[1]?.endsWith('light-fixtures.ts')) {
  prepareLightFixtures().finally(() => db.$disconnect());
}
