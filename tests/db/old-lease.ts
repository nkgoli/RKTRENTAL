import type { PrismaClient } from '@prisma/client';

/**
 * A lease sent before the agreement was one document, with every id fixed. Signed agreements are
 * checked against a hash of what was sent, so reading such a lease has to give the same hash for good.
 */
const id = (name: string) => `old-lease-${name}`;
export const oldLease = {
  organizationId: id('org'),
  withTemplate: id('a'),
  withoutTemplate: id('b'),
};

const wizard = (leaseTemplate: object | null) => ({
  unitId: id('unit'),
  startDate: '2070-01-01',
  endDate: '2070-12-31',
  leaseType: 'fixed',
  endOption: 'full-year',
  customEndDate: '',
  monthlyRent: '1500',
  deposit: '1,500.00',
  petDepositEnabled: true,
  petDeposit: '250',
  options: ['auto-renew', 'subletting'],
  clauses: ['residential-use', 'utilities'],
  rules: ['quiet-hours'],
  disclosures: ['mold'],
  customClause: 'No boats on the lawn.',
  customRules: 'Shoes off inside.',
  lessorName: 'Harbor Homes LLC',
  lessorAddress: '100 Main Street',
  lessorEmail: '',
  tenantIds: [id('tenant')],
  primaryTenantId: id('tenant'),
  tenantUtilities: ['Water'],
  landlordUtilities: ['Water', 'Trash'],
  placeholderValues: { quiet_hours: '10 pm to 7 am', landlord_name: 'Someone else' },
  template: leaseTemplate,
  termOverrides: { rent: { body: 'Rent is due on the 1st.' } },
});
const template = {
  id: id('template'),
  name: 'Residential lease',
  version: 1,
  defaultFees: { lateFee: '75', graceDays: 5, moveInFee: '', petDeposit: '' },
  items: [
    {
      id: 'rent',
      section: 'CLAUSE',
      title: 'Rent',
      body: 'The lessee pays {{monthly_rent}}.',
      order: 0,
      required: true,
      includeWhen: 'ALWAYS',
    },
    {
      id: 'quiet',
      section: 'RULE',
      title: 'Quiet hours',
      body: 'Quiet hours are {{quiet_hours}}.',
      order: 1,
      required: false,
      includeWhen: 'ALWAYS',
    },
  ],
};

export async function createOldLeases(client: PrismaClient) {
  const { organizationId } = oldLease;
  await client.organization.create({ data: { id: organizationId, name: 'Old leases' } });
  const user = (name: string, role: 'OWNER' | 'TENANT') =>
    client.user.create({
      data: {
        id: id(role),
        organizationId,
        role,
        name,
        email: `${id(role)}@example.test`.toLowerCase(),
      },
    });
  const owner = await user('Olive Owner', 'OWNER');
  const account = await user('Tom Tenant', 'TENANT');
  await client.tenant.create({
    data: {
      id: id('tenant'),
      organizationId,
      userId: account.id,
      name: account.name,
      email: account.email,
    },
  });
  await client.property.create({
    data: {
      id: id('property'),
      organizationId,
      ownerId: owner.id,
      name: 'Old Oaks',
      type: 'MULTI_UNIT',
      street: '1 Test St',
      city: 'Austin',
      state: 'TX',
      postalCode: '78701',
      yearBuilt: 1970,
    },
  });
  await client.unit.create({
    data: { id: id('unit'), organizationId, propertyId: id('property'), number: '1' },
  });
  await client.leaseTemplate.create({
    data: {
      id: id('template'),
      organizationId,
      name: template.name,
      version: 1,
      defaultFees: template.defaultFees,
    },
  });
  const terms = {
    organizationId,
    unitId: id('unit'),
    startDate: new Date('2070-01-01'),
    endDate: new Date('2070-12-31'),
    monthlyRent: '1500.00',
    deposit: '1500.00',
    lateFee: '75.00',
    graceDays: 5,
    petDeposit: '250.00',
    status: 'ACTIVE' as const,
  };
  await client.lease.create({
    data: {
      ...terms,
      id: oldLease.withTemplate,
      templateId: id('template'),
      templateVersion: 1,
      termsSnapshot: {
        template,
        context: { leaseType: 'fixed', values: { monthly_rent: '$1,500.00' } },
        items: [{ ...template.items[0], body: 'Rent is due on the 1st.' }],
        overrides: { rent: { body: 'Rent is due on the 1st.' } },
      },
    },
  });
  await client.leaseDraft.create({
    data: {
      organizationId,
      leaseId: oldLease.withTemplate,
      step: 9,
      furthestStep: 9,
      data: { draft: wizard(template), renewId: null },
    },
  });
  await client.lease.create({
    data: {
      ...terms,
      id: oldLease.withoutTemplate,
      startDate: new Date('2071-01-01'),
      endDate: new Date('2071-12-31'),
      termsSnapshot: {
        wizard: { ...wizard(null), startDate: '2071-01-01', endDate: '2071-12-31' },
        renewsLeaseId: 'an-older-lease',
      },
    },
  });
  for (const leaseId of [oldLease.withTemplate, oldLease.withoutTemplate])
    await client.leaseTenant.create({
      data: { organizationId, leaseId, tenantId: id('tenant'), isPrimary: true },
    });
}
