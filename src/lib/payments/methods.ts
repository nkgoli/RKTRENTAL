import type { PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import type { Payer, PaymentMethodType, PaymentsProvider } from '@/lib/providers/types';
import { askEach } from './ask-each';
import { providerBehind, providerOf, typeOf, type Place } from './provider';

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
  /** Whether a card is a credit, a debit or a prepaid card. */
  funding: string | null;
};

/** What a tenant can add, and how long money from a bank is on its way. */
export type MethodOffer = { takes: PaymentMethodType[]; bankTakes: string };

type Options = { client?: PrismaClient; provider?: PaymentsProvider };
type Tenant = { organizationId: string; tenantId: string };

export const offerOf = ({ takes, bankTakes }: PaymentsProvider): MethodOffer => ({
  takes: [...takes],
  bankTakes,
});

/** Another provider, or another account there, can't use what was saved with them. */
const keptWith = ({ name, accountId }: PaymentsProvider) => ({
  provider: name,
  accountId,
  problem: null,
  removedAt: null,
});

/** Those that work (`works`, for the database). */
export const usable = (provider: PaymentsProvider) => ({
  ...keptWith(provider),
  type: { in: [...provider.takes] },
  confirmUrl: null,
});

const inOrder = [{ createdAt: 'asc' as const }, { id: 'asc' as const }];
const shown = { id: true, type: true, last4: true, brand: true, funding: true };

/** What they can pay with now. */
export async function savedMethods(
  { organizationId, tenantId }: Tenant,
  provider: PaymentsProvider | null,
  client: PrismaClient = db,
): Promise<SavedMethod[]> {
  if (!provider) return [];
  const methods = await client.paymentMethod.findMany({
    where: { organizationId, tenantId, ...usable(provider) },
    orderBy: inOrder,
    select: shown,
  });
  return methods.map((method) => ({ ...method, type: typeOf(method.type) }));
}

/** A bank account that they still have to confirm, and the page on which they do. */
export type UnconfirmedMethod = SavedMethod & { confirmUrl: string };

export async function unconfirmedMethods(
  { organizationId, tenantId }: Tenant,
  provider: PaymentsProvider | null,
  client: PrismaClient = db,
): Promise<UnconfirmedMethod[]> {
  if (!provider) return [];
  const methods = await client.paymentMethod.findMany({
    where: { organizationId, tenantId, ...keptWith(provider), confirmUrl: { not: null } },
    orderBy: inOrder,
    select: { ...shown, confirmUrl: true },
  });
  return methods.map((method) => ({
    ...method,
    type: typeOf(method.type),
    confirmUrl: method.confirmUrl!,
  }));
}

/**
 * Asks about bank accounts that waited for the tenant to confirm them: one, all of a tenant's, or all
 * there are. One that can't be confirmed any more, like after too many wrong tries, is of no use: they
 * add it again. False when there was no answer to some.
 */
export async function askAboutMethods(
  which: { organizationId?: string; tenantId?: string; setupId?: string },
  { client = db, provider: given }: Options = {},
): Promise<boolean> {
  const waiting = await client.paymentMethod.findMany({
    where: { ...which, confirmUrl: { not: null }, problem: null, removedAt: null },
    select: { id: true, organizationId: true, provider: true, accountId: true, setupId: true },
    orderBy: inOrder,
  });
  return askEach(
    waiting,
    ({ accountId }) => `${accountId}`,
    async ({ id, organizationId, setupId, ...place }) => {
      const provider =
        setupId && (await providerBehind(organizationId, place, { client, provider: given }));
      if (!provider) return;
      const confirmed = await provider.confirmedMethod({ setupId });
      if (confirmed === 'waits') return;
      await client.paymentMethod.updateMany({
        where: { id, confirmUrl: { not: null } },
        data: confirmed === 'yes' ? { confirmUrl: null } : { problem: 'unusable' },
      });
    },
  );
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

/** The provider's page on which they add one. Null while nobody takes such payments, or for a stranger. */
export async function addMethodPage(
  tenant: Tenant,
  { type, back, origin }: { type: PaymentMethodType; back: string; origin: () => string },
  { client = db, provider: given }: Options = {},
): Promise<string | null> {
  const [provider, payer] = await Promise.all([
    providerOf(tenant.organizationId, { client, provider: given }),
    payerOf(tenant, client),
  ]);
  if (!provider?.takes.includes(type) || !payer) return null;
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
): Promise<{ id: string; confirmUrl: string | null } | null> {
  const { organizationId, tenantId } = tenant;
  const [provider, payer] = await Promise.all([
    providerOf(organizationId, { client, provider: given }),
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
        select: { id: true, confirmUrl: true },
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
    const provider = await providerBehind(organizationId, outcome, { client, provider: given });
    await provider?.removeMethod({ token: outcome.providerToken });
  } catch (error) {
    console.error('A payment method is still at the provider', error);
  }
  return 'removed';
}
