import type { Prisma, PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { providerBehind } from '@/lib/payments/provider';
import type { PaymentsProvider } from '@/lib/providers/types';
import { lockTenantContacts } from './identity';

/**
 * A tenant who was added by mistake can be deleted, with everything that is only about them. Whoever has
 * been on a lease, reported a repair or been written to is part of a record, and stays.
 */

type Client = PrismaClient | Prisma.TransactionClient;

/** Counted, as a question names it: "2 leases". */
export type TenantRemoval = {
  /** What is kept, so that they can't be deleted. */
  kept: string[];
  /** What is deleted with them. */
  gone: string[];
};
type Options = {
  client?: PrismaClient;
  /** Whoever asks may know how they pay. */
  money: boolean;
  provider?: PaymentsProvider;
};

const lease = { select: { id: true, status: true } } as const;
const holds = {
  user: {
    select: {
      ...{ id: true, role: true, passwordHash: true },
      maintenanceEvents: { select: { maintenanceRequestId: true } },
    },
  },
  leases: { select: { lease } },
  formerLeases: { select: { lease } },
  leaseEvents: { select: { lease } },
  agreementParties: { select: { agreement: { select: { lease } } } },
  conversations: { select: { conversation: { select: { id: true, count: true } } } },
  paymentMethods: {
    select: {
      ...{ provider: true, accountId: true, providerToken: true, removedAt: true },
      payments: { select: { lease } },
    },
  },
  maintenanceRequests: { select: { id: true } },
  _count: { select: { notes: true } },
} as const satisfies Prisma.TenantSelect;

/** All that hangs on a tenant, or null if there is none of that id. */
async function held(client: Client, organizationId: string, id: string) {
  const tenant = await client.tenant.findFirst({ where: { id, organizationId }, select: holds });
  if (!tenant) return null;
  // What they wrote down about a home, moving in or out.
  const entries = await client.conditionEntry.findMany({
    where: { organizationId, side: 'TENANT', byId: id },
    select: { room: { select: { report: { select: { lease } } } } },
  });
  const { user, ...their } = tenant;
  return {
    ...their,
    login: user?.role === 'TENANT' ? user : null,
    reports: entries.map(({ room }) => room.report),
  };
}
type Held = NonNullable<Awaited<ReturnType<typeof held>>>;

const counted = (count: number, one: string) =>
  count ? [`${count} ${one}${count === 1 ? '' : 's'}`] : [];

function removalOf(their: Held, money: boolean): TenantRemoval {
  const leases = new Map(
    [
      ...their.leases,
      ...their.formerLeases,
      ...their.leaseEvents,
      ...their.agreementParties.map(({ agreement }) => agreement),
      ...their.paymentMethods.flatMap(({ payments }) => payments),
      ...their.reports,
    ].map((one) => [one.lease.id, one.lease.status]),
  );
  const drafts = [...leases.values()].filter((status) => status === 'DRAFT').length;
  // Also those of others that they wrote on.
  const repairs = new Set([
    ...their.maintenanceRequests.map(({ id }) => id),
    ...(their.login?.maintenanceEvents ?? []).map((event) => event.maintenanceRequestId),
  ]);
  const messages = their.conversations.reduce((sum, one) => sum + one.conversation.count, 0);
  const methods = their.paymentMethods.filter(({ removedAt }) => !removedAt).length;
  return {
    kept: [
      ...counted(leases.size - drafts, 'lease'),
      ...counted(drafts, 'lease draft'),
      ...counted(repairs.size, 'repair'),
      ...counted(messages, 'message'),
    ],
    gone: [
      ...counted(their._count.notes, 'note'),
      ...(their.login ? [their.login.passwordHash ? 'their login' : 'their invite'] : []),
      ...counted(money ? methods : 0, 'saved payment method'),
    ],
  };
}

export async function loadTenantRemoval(
  organizationId: string,
  tenantId: string,
  { client = db, money }: Options,
): Promise<TenantRemoval | null> {
  const their = await held(client, organizationId, tenantId);
  return their && removalOf(their, money);
}

/**
 * Deletes a tenant, as long as nothing of theirs has to be kept and only that goes along which the
 * question named. Otherwise nothing happens, and what is there now is the answer.
 */
export async function deleteTenant(
  organizationId: string,
  tenantId: string,
  named: readonly string[],
  { client = db, money, provider: given }: Options,
): Promise<{ deleted: true } | { removal: TenantRemoval } | null> {
  type Done = { removal: TenantRemoval } | { methods: Held['paymentMethods'] };
  const done = await client.$transaction(async (tx): Promise<Done | null> => {
    await lockTenantContacts(tx, organizationId);
    // Whoever wants to write down something of theirs waits until this is through, and finds nobody.
    await tx.$queryRaw`SELECT id FROM "Tenant" WHERE id = ${tenantId} AND "organizationId" = ${organizationId} FOR UPDATE`;
    const their = await held(tx, organizationId, tenantId);
    if (!their) return null;
    const removal = removalOf(their, money);
    if (removal.kept.length || removal.gone.join() !== named.join()) return { removal };

    const theirs = { organizationId, tenantId };
    // They can still be made a tenant once more.
    await tx.application.updateMany({
      where: { organizationId, promotedTenantId: tenantId },
      data: { promotedTenantId: null, promotedAt: null, promotedBy: null },
    });
    await tx.autopay.deleteMany({ where: theirs });
    await tx.paymentMethod.deleteMany({ where: theirs });
    await tx.conversation.deleteMany({
      where: { organizationId, tenants: { some: { tenantId } } },
    });
    await tx.tenant.delete({ where: { id: tenantId } });
    if (their.login) await endLogin(tx, organizationId, their.login.id);
    return { methods: their.paymentMethods.filter(({ removedAt }) => !removedAt) };
  });
  if (!done || 'removal' in done) return done;
  // They are gone from the app by now, whatever the provider says.
  for (const { providerToken: token, ...place } of done.methods)
    try {
      const provider = await providerBehind(organizationId, place, { client, provider: given });
      await provider?.removeMethod({ token });
    } catch (error) {
      console.error('A payment method is still at the provider', error);
    }
  return { deleted: true };
}

/** A tenant's login goes with them. Where something was signed or written with it, its name stays. */
export async function endLogin(
  tx: Prisma.TransactionClient,
  organizationId: string,
  userId: string,
): Promise<void> {
  const where = { id: userId, organizationId };
  const { count } = await tx.user.deleteMany({
    where: { ...where, agreementParties: { none: {} }, maintenanceEvents: { none: {} } },
  });
  if (!count) await tx.user.updateMany({ where, data: { passwordHash: null } });
}
