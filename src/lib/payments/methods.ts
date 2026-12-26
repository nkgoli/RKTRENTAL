import type { PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import type { Payer, PaymentMethodType, PaymentsProvider } from '@/lib/providers/types';
import { providerBehind, providerOf, type Place } from './provider';

/**
 * What tenants pay with. They add a bank account or a card on the provider's page, so its number never
 * gets here: the app keeps what stands for it there, and its last four digits.
 */

export type SavedMethod = {
  id: string;
  type: PaymentMethodType;
  last4: string | null;
  /** The bank, or the kind of card. */
  brand: string | null;
};

type Options = { client?: PrismaClient; provider?: PaymentsProvider };
type Tenant = { organizationId: string; tenantId: string };

/** Those that work. Another provider, or another account there, can't use what was saved with them. */
export const usable = (provider: PaymentsProvider | null) => ({
  ...(provider && { provider: provider.name, accountId: provider.accountId }),
  problem: null,
  removedAt: null,
});

/** What they can pay with now. */
export async function savedMethods(
  { organizationId, tenantId }: Tenant,
  provider: PaymentsProvider | null,
  client: PrismaClient = db,
): Promise<SavedMethod[]> {
  if (!provider) return [];
  const methods = await client.paymentMethod.findMany({
    where: { organizationId, tenantId, ...usable(provider) },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, type: true, last4: true, brand: true },
  });
  return methods.map(({ type, ...method }) => ({
    ...method,
    type: type === 'card' ? 'card' : 'ach',
  }));
}

/** The tenant as somebody who pays. Only who has or had a lease does. */
async function payerOf(
  { organizationId, tenantId }: Tenant,
  client: PrismaClient,
): Promise<Payer | null> {
  const tenant = await client.tenant.findFirst({
    where: {
      id: tenantId,
      organizationId,
      leases: { some: { lease: { status: { not: 'DRAFT' } } } },
    },
    select: { name: true, email: true },
  });
  return tenant && { organizationId, tenantId, ...tenant };
}

/** The provider's page on which they add one. Null while nobody takes payments, or for a stranger. */
export async function addMethodPage(
  tenant: Tenant,
  { type, back, origin }: { type: PaymentMethodType; back: string; origin: () => string },
  { client = db, provider: given }: Options = {},
): Promise<string | null> {
  const [provider, payer] = await Promise.all([
    providerOf(tenant.organizationId, given),
    payerOf(tenant, client),
  ]);
  if (!provider || !payer) return null;
  // They stay the same person there, however much they add.
  const known = await client.paymentMethod.findFirst({
    where: {
      organizationId: tenant.organizationId,
      tenantId: tenant.tenantId,
      provider: provider.name,
      accountId: provider.accountId,
      customer: { not: null },
    },
    orderBy: { createdAt: 'desc' },
    select: { customer: true },
  });
  return provider.addMethod({ payer, customer: known?.customer ?? null, type, back, origin });
}

/** Saves what they added there, by the id that the provider sent them back with. Null when it is nothing of theirs. */
export async function keepAddedMethod(
  tenant: Tenant,
  id: string,
  { client = db, provider: given }: Options = {},
): Promise<{ id: string } | null> {
  const { organizationId, tenantId } = tenant;
  const [provider, payer] = await Promise.all([
    providerOf(organizationId, given),
    payerOf(tenant, client),
  ]);
  const added = provider && payer && (await provider.addedMethod({ id, payer }));
  if (!provider || !added) return null;
  const { token: providerToken, ...about } = added;
  const known = { provider: provider.name, providerToken };
  // Opened again, the page they came back to must not save it twice. One that they removed is back.
  await client.paymentMethod.createMany({
    data: { ...known, ...about, accountId: provider.accountId, organizationId, tenantId },
    skipDuplicates: true,
  });
  const { count } = await client.paymentMethod.updateMany({
    where: { ...known, accountId: provider.accountId, organizationId, tenantId },
    data: { ...about, problem: null, removedAt: null },
  });
  return count
    ? client.paymentMethod.findUnique({
        where: { provider_providerToken: known },
        select: { id: true },
      })
    : null;
}

/** Removes one. Autopay has to be told what to pay with instead first. */
export async function removeMethod(
  { organizationId, tenantId }: Tenant,
  id: string,
  { client = db, provider: given, now = new Date() }: Options & { now?: Date } = {},
): Promise<'removed' | 'autopay' | null> {
  const outcome = await client.$transaction(async (tx) => {
    // Nobody turns autopay on with it at the same moment: that takes the same row.
    const [method] = await tx.$queryRaw<(Place & { providerToken: string })[]>`
      SELECT "provider", "accountId", "providerToken" FROM "PaymentMethod"
      WHERE "id" = ${id} AND "organizationId" = ${organizationId} AND "tenantId" = ${tenantId}
        AND "removedAt" IS NULL
      FOR UPDATE`;
    if (!method) return null;
    const uses = { organizationId, paymentMethodId: id, stoppedAt: null };
    if (await tx.autopay.count({ where: uses })) return 'autopay' as const;
    await tx.paymentMethod.update({ where: { id }, data: { removedAt: now } });
    return method;
  });
  if (!outcome || outcome === 'autopay') return outcome;
  // It is gone from the app by now, whatever the provider says.
  try {
    const provider = await providerBehind(organizationId, outcome, given);
    await provider?.removeMethod({ token: outcome.providerToken });
  } catch (error) {
    console.error('A payment method is still at the provider', error);
  }
  return 'removed';
}
