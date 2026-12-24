import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { settle } from '@/lib/lease-create/draft-model';
import { saveLeaseDraft } from '@/lib/lease-create/drafts';
import { startingFees } from '@/lib/lease-create/fees';
import { newLeaseDraft } from '@/lib/lease-create/start';
import type { WizardDraft } from '@/lib/lease-create/types';
import { smallLease } from '../lease-create/small-lease';

/** A landlord with two units and a tenant who can sign. */
export async function createHome(
  client: PrismaClient,
  { state = 'TX', listedRent = '1500.00' } = {},
) {
  const suffix = randomUUID();
  const organizationId = `flow-${suffix}`;
  await client.organization.create({ data: { id: organizationId, name: 'Harbor Homes LLC' } });
  const user = (role: 'OWNER' | 'TENANT', name: string) =>
    client.user.create({
      data: { organizationId, role, name, email: `${role}-${suffix}@example.test`.toLowerCase() },
    });
  const owner = await user('OWNER', 'Olive Owner');
  const account = await user('TENANT', 'Tom Tenant');
  const tenant = await client.tenant.create({
    data: { organizationId, userId: account.id, name: account.name, email: account.email },
  });
  const property = await client.property.create({
    data: {
      organizationId,
      ownerId: owner.id,
      name: 'Test Oaks',
      type: 'MULTI_UNIT',
      street: '1 Test St',
      city: 'Austin',
      state,
      postalCode: '78701',
      yearBuilt: 1990,
    },
  });
  const unit = (number: string) =>
    client.unit.create({ data: { organizationId, propertyId: property.id, number, listedRent } });
  return {
    organizationId,
    owner,
    account,
    tenant,
    property,
    unit: await unit('1'),
    otherUnit: await unit('2'),
  };
}
export type Home = Awaited<ReturnType<typeof createHome>>;

/** A finished draft on the small test lease, saved the way the builder saves it. */
export async function createDraft(
  client: PrismaClient,
  h: Home,
  change: Partial<WizardDraft> = {},
) {
  const draft = settle({
    ...(await newLeaseDraft(h.organizationId, { unitId: h.unit.id, tenants: [h.tenant] }, client)),
    template: smallLease(),
    ...startingFees(smallLease(), 'TX', '1500'),
    startDate: '2070-01-01',
    lessorAddress: '100 Main Street',
    ...change,
  });
  const result = await saveLeaseDraft(h.organizationId, { step: 5, draft }, client);
  if (!result.ok) throw new Error(JSON.stringify(result));
  return { draft, leaseId: result.leaseId, savedAt: result.savedAt };
}
