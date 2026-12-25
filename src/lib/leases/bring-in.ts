import type { Prisma, PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { heldPaymentRef, toCents } from '@/lib/ledger/core';
import { holdDeposit } from '@/lib/ledger/held-deposit';
import { ensureLeaseSetupCharges } from '@/lib/ledger/lease-setup';
import { ensureRentCharges, lockLedger } from '@/lib/ledger/store';
import { lockTenantContacts, matchingTenantContacts } from '@/lib/tenants/identity';
import type { NewTenant, SignedLease } from './bring-in-fields';
import { recordLeaseEvents } from './events';
import {
  assertAfterOthers,
  assertAvailable,
  LeaseServiceError,
  lockUnit,
  overlapError,
  takeOver,
} from './service';

/**
 * Tenants who came with a lease that nobody signed in the app. It runs as it was signed; only rent from
 * the day that was chosen is charged. A lease that was entered by mistake can be removed until the app
 * has done something with it.
 */

type Options = { client?: PrismaClient; now?: Date };

type AddedTenant = Pick<NewTenant, 'name' | 'email'> & { id: string };

const plain = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();

/** Whoever was a tenant before, by their email and their name, keeps their page. */
async function tenantsFor(
  tx: Prisma.TransactionClient,
  organizationId: string,
  tenants: NewTenant[],
): Promise<AddedTenant[]> {
  await lockTenantContacts(tx, organizationId);
  const added: AddedTenant[] = [];
  for (const [index, { name, email, phone }] of tenants.entries()) {
    const known = email ? await matchingTenantContacts(tx, organizationId, email) : [];
    const same = known.find((tenant) => plain(tenant.name) === plain(name));
    if (known.length && !same)
      throw new LeaseServiceError(`${known[0].name} has this email.`, `email${index}`);
    if (same) {
      if (phone && !same.phone)
        await tx.tenant.updateMany({ where: { id: same.id, organizationId }, data: { phone } });
      added.push({ id: same.id, name: same.name, email });
      continue;
    }
    const { id } = await tx.tenant.create({
      data: { organizationId, name, email, phone },
      select: { id: true },
    });
    added.push({ id, name, email });
  }
  return added;
}

export async function bringInLease(
  organizationId: string,
  unitId: string,
  { tenants, depositPaid, ...terms }: SignedLease,
  actorName: string,
  { client = db, now = new Date() }: Options = {},
): Promise<{ leaseId: string; tenants: AddedTenant[] }> {
  const created = await client
    .$transaction(async (tx) => {
      const people = await tenantsFor(tx, organizationId, tenants);
      await lockUnit(tx, organizationId, unitId);
      await assertAvailable(tx, organizationId, unitId, terms);
      await assertAfterOthers(tx, organizationId, unitId, terms.startDate);
      const { id: leaseId } = await tx.lease.create({
        data: {
          organizationId,
          unitId,
          ...terms,
          status: 'ACTIVE',
          eSignStatus: 'SIGNED_ELSEWHERE',
        },
        select: { id: true },
      });
      await tx.leaseTenant.createMany({
        data: people.map((tenant, index) => ({
          organizationId,
          leaseId,
          tenantId: tenant.id,
          isPrimary: index === 0,
        })),
      });
      await tx.unit.updateMany({
        where: { id: unitId, organizationId },
        data: { status: 'OCCUPIED' },
      });
      const lease = { id: leaseId, unitId, startDate: terms.startDate };
      await takeOver(tx, organizationId, lease, { now });
      if (depositPaid) await holdDeposit(tx, organizationId, lease, toCents(terms.deposit), now);
      await ensureLeaseSetupCharges(tx, organizationId, leaseId);
      await recordLeaseEvents(tx, organizationId, leaseId, [
        { kind: 'CREATED', actorName, message: 'Signed lease added' },
      ]);
      return { leaseId, tenants: people };
    })
    .catch(overlapError);
  await ensureRentCharges(organizationId, now, client);
  return created;
}

const own = (organizationId: string, leaseId: string) =>
  ({ id: leaseId, organizationId, status: 'ACTIVE', eSignStatus: 'SIGNED_ELSEWHERE' }) as const;

/** Whether nothing has happened with a lease since it was entered, other than its own charges. */
export async function isRemovable(
  organizationId: string,
  leaseId: string,
  client: PrismaClient | Prisma.TransactionClient = db,
): Promise<boolean> {
  const found = await client.lease.count({
    where: {
      ...own(organizationId, leaseId),
      payments: { every: { providerReference: heldPaymentRef(leaseId), status: 'SUCCEEDED' } },
      agreements: { none: {} },
      reminderPreviews: { none: {} },
      autopaySettings: { none: {} },
      offers: { none: {} },
      documents: { every: { agreementFiles: { none: {} } } },
    },
  });
  if (!found) return false;
  const [drafts, leases] = await Promise.all([
    client.leaseDraft.count({
      where: { organizationId, data: { path: ['renewId'], equals: leaseId } },
    }),
    client.lease.count({
      where: { organizationId, termsSnapshot: { path: ['renewsLeaseId'], equals: leaseId } },
    }),
  ]);
  return !drafts && !leases;
}

/**
 * The tenants who are here only because of this lease. A login they have been sent and never used goes
 * with them; whoever has chosen a password keeps it.
 */
export const leavingWith = (
  organizationId: string,
  leaseId: string,
  client: PrismaClient | Prisma.TransactionClient = db,
): Promise<{ id: string; userId: string | null }[]> =>
  client.tenant.findMany({
    where: {
      organizationId,
      leases: { some: { leaseId }, every: { leaseId } },
      OR: [
        { userId: null },
        {
          user: {
            passwordHash: null,
            maintenanceEvents: { none: {} },
            agreementParties: { none: {} },
          },
        },
      ],
      leaseEvents: { every: { leaseId } },
      notes: { none: {} },
      paymentMethods: { none: {} },
      agreementParties: { none: {} },
      maintenanceRequests: { none: {} },
      promotedApplications: { none: {} },
    },
    select: { id: true, userId: true },
  });

/** Takes a lease that was entered by mistake away again, with its charges, files and new tenants. */
export async function removeBroughtIn(
  organizationId: string,
  leaseId: string,
  {
    client = db,
    removeBytes,
  }: Pick<Options, 'client'> & { removeBytes?: (storageKey: string) => Promise<void> } = {},
): Promise<{ unitId: string; propertyId: string }> {
  const { storageKeys, ...removed } = await client.$transaction(async (tx) => {
    await lockTenantContacts(tx, organizationId);
    const lease = await tx.lease.findFirst({
      where: { id: leaseId, organizationId },
      select: {
        unitId: true,
        unit: { select: { propertyId: true } },
      },
    });
    if (!lease) throw new LeaseServiceError('This lease was removed already.');
    const { unitId } = lease;
    await lockUnit(tx, organizationId, unitId);
    await lockLedger(tx, organizationId, leaseId);
    if (!(await isRemovable(organizationId, leaseId, tx)))
      throw new LeaseServiceError('This lease is in use. Terminate it instead.');
    // Nobody chooses a password while their login is taken away.
    await tx.$queryRaw`
      SELECT login.id FROM "User" login
      JOIN "Tenant" t ON t."userId" = login.id
      JOIN "LeaseTenant" l ON l."tenantId" = t.id
      WHERE l."leaseId" = ${leaseId} AND l."organizationId" = ${organizationId}
      FOR UPDATE OF login`;
    const people = await leavingWith(organizationId, leaseId, tx);
    const where = { organizationId, leaseId };
    const files = await tx.document.findMany({ where, select: { storageKey: true } });
    await tx.document.deleteMany({ where });
    await tx.payment.deleteMany({ where });
    await tx.charge.deleteMany({ where });
    const { count } = await tx.lease.deleteMany({ where: own(organizationId, leaseId) });
    if (count !== 1) throw new LeaseServiceError('This lease was removed already.');
    await tx.tenant.deleteMany({
      where: { organizationId, id: { in: people.map(({ id }) => id) } },
    });
    await tx.user.deleteMany({
      where: { organizationId, id: { in: people.flatMap(({ userId }) => userId ?? []) } },
    });
    const others = await tx.lease.count({ where: { organizationId, unitId, status: 'ACTIVE' } });
    if (!others)
      await tx.unit.updateMany({
        where: { id: unitId, organizationId },
        data: { status: 'VACANT' },
      });
    return {
      unitId,
      propertyId: lease.unit.propertyId,
      storageKeys: files.map(({ storageKey }) => storageKey),
    };
  });
  if (storageKeys.length) {
    const remove = removeBytes ?? (await storageRemover());
    // Nobody can reach a file that is left over; the lease is gone either way.
    await Promise.all(storageKeys.map((key) => remove(key).catch(() => undefined)));
  }
  return removed;
}

async function storageRemover() {
  const { getStorage } = await import('@/lib/storage/config');
  const storage = getStorage();
  return (key: string) => storage.delete(key);
}
