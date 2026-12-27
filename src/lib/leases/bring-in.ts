import type { Prisma, PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import {
  addMonths,
  dayBefore,
  heldPaymentRef,
  monthKey,
  monthStart,
  toCents,
  type Cents,
} from '@/lib/ledger/core';
import { holdDeposit } from '@/lib/ledger/held-deposit';
import { ensureLeaseSetupCharges } from '@/lib/ledger/lease-setup';
import { ensureRentCharges, lockLedger } from '@/lib/ledger/store';
import { formatDate } from '@/lib/properties/format';
import { takeRulesFrom } from '@/lib/rules/leaving';
import { removeStored } from '@/lib/storage/remove';
import { lockTenantContacts, matchingTenantContacts } from '@/lib/tenants/identity';
import type { NewTenant, PastLease, SignedLease } from './bring-in-fields';
import { goOnTogether, neverStarted, nextStart, onLease, runsThrough } from './current';
import { recordLeaseEvents } from './events';
import {
  assertAfterOthers,
  assertAvailable,
  LeaseServiceError,
  lockUnit,
  overlapError,
  takeOver,
} from './service';
import { keepSettings } from './settings';
import { stayLease, stayWith } from './tenancy';

/**
 * Leases that nobody signed in the app: of tenants who came with theirs, of tenants whose next one was
 * signed on paper, and those that are over. One that runs does so as it was signed; only rent from the
 * day that was chosen is charged. A lease that was entered by mistake can be removed until the app has
 * done something with it.
 */

type Options = { client?: PrismaClient; now?: Date };

export type AddedTenant = Pick<NewTenant, 'name' | 'email'> & { id: string };

const plain = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();

/** Whoever was a tenant before, by their id or by their email and their name, keeps their page. */
export async function tenantsFor(
  tx: Prisma.TransactionClient,
  organizationId: string,
  { known: ids, tenants }: { known: string[]; tenants: NewTenant[] },
): Promise<{ all: AddedTenant[]; typed: AddedTenant[] }> {
  await lockTenantContacts(tx, organizationId);
  const here = await tx.tenant.findMany({
    where: { organizationId, id: { in: ids } },
    select: { id: true, name: true, email: true },
  });
  if (here.length !== ids.length) throw new LeaseServiceError('A tenant is gone. Reload the page.');
  const added: AddedTenant[] = [];
  for (const [index, { name, email, phone }] of tenants.entries()) {
    const known = email ? await matchingTenantContacts(tx, organizationId, email) : [];
    const same = known.find((tenant) => plain(tenant.name) === plain(name));
    if (known.length && !same)
      throw new LeaseServiceError(`${known[0].name} has this email.`, `email${index}`);
    if (same) {
      if (ids.includes(same.id) || added.some(({ id }) => id === same.id))
        throw new LeaseServiceError(`${same.name} is on it already.`, `name${index}`);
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
  const inOrder = ids.map((id) => here.find((tenant) => tenant.id === id)!);
  return { all: [...inOrder, ...added], typed: added };
}

const putOn = (
  tx: Prisma.TransactionClient,
  organizationId: string,
  leaseId: string,
  tenants: AddedTenant[],
) =>
  tx.leaseTenant.createMany({
    data: tenants.map(({ id: tenantId }, index) => ({
      organizationId,
      leaseId,
      tenantId,
      isPrimary: index === 0,
    })),
  });

const asOnLease = ({ id: tenantId }: AddedTenant) => ({ tenantId, joinedOn: null });

type Renewed = { id: string; depositCents: Cents };

/** The lease that some of these tenants go on from. Its deposit stays where it is, unless it went back. */
async function renewedBy(
  tx: Prisma.TransactionClient,
  organizationId: string,
  unitId: string,
  tenants: AddedTenant[],
  terms: Pick<SignedLease, 'startDate' | 'endDate' | 'term'>,
): Promise<Renewed | null> {
  const earlier = await tx.lease.findMany({
    where: { organizationId, unitId, startDate: { lt: terms.startDate } },
    select: { ...stayLease, deposit: true, depositReturn: { select: { sentAt: true } } },
  });
  const own = {
    ...{ id: '', unitId, status: 'ACTIVE' as const, moveOutDate: null },
    ...{ startDate: terms.startDate, endDate: terms.endDate, term: terms.term },
    tenants: tenants.map(asOnLease),
    formerTenants: [],
  };
  const id = stayWith([...earlier, own], own.id).at(-2)?.id;
  const before = earlier.find((lease) => lease.id === id);
  if (!before || before.depositReturn?.sentAt) return null;
  return { id: before.id, depositCents: toCents(before.deposit) };
}

export async function bringInLease(
  organizationId: string,
  unitId: string,
  { known, tenants, depositPaid, ...terms }: SignedLease,
  actorName: string,
  { client = db, now = new Date() }: Options = {},
): Promise<{ leaseId: string; tenants: AddedTenant[] }> {
  const created = await client
    .$transaction(async (tx) => {
      const people = await tenantsFor(tx, organizationId, { known, tenants });
      await lockUnit(tx, organizationId, unitId);
      await assertAvailable(tx, organizationId, unitId, terms);
      await assertAfterOthers(tx, organizationId, unitId, terms.startDate);
      const renewed = await renewedBy(tx, organizationId, unitId, people.all, terms);
      const { id: leaseId } = await tx.lease.create({
        data: {
          organizationId,
          unitId,
          ...terms,
          status: 'ACTIVE',
          eSignStatus: 'SIGNED_ELSEWHERE',
          ...(renewed ? { termsSnapshot: { renewsLeaseId: renewed.id } } : {}),
        },
        select: { id: true },
      });
      await putOn(tx, organizationId, leaseId, people.all);
      await tx.unit.updateMany({
        where: { id: unitId, organizationId },
        data: { status: 'OCCUPIED' },
      });
      const lease = { id: leaseId, unitId, startDate: terms.startDate };
      await takeOver(tx, organizationId, lease, { now });
      await keepSettings(tx, organizationId, leaseId);
      const more = toCents(terms.deposit) - (renewed?.depositCents ?? 0);
      if (depositPaid) await holdDeposit(tx, organizationId, lease, more, now);
      await ensureLeaseSetupCharges(tx, organizationId, leaseId);
      await recordLeaseEvents(tx, organizationId, leaseId, [
        { kind: 'CREATED', actorName, message: 'Signed lease added' },
      ]);
      if (renewed)
        await recordLeaseEvents(tx, organizationId, renewed.id, [{ kind: 'RENEWED', actorName }]);
      return { leaseId, tenants: people.typed };
    })
    .catch(overlapError);
  await ensureRentCharges(organizationId, now, client);
  return created;
}

/**
 * A lease that is over, of a home that somebody else can have by now. Nothing was charged for it in the
 * app and nothing is: its rent counts as none that was due.
 */
export async function addPastLease(
  organizationId: string,
  unitId: string,
  { known, tenants, leftOn, startDate, endDate, monthlyRent }: PastLease,
  actorName: string,
  { client = db }: Pick<Options, 'client'> = {},
): Promise<{ leaseId: string; tenants: AddedTenant[] }> {
  return client.$transaction(async (tx) => {
    const people = await tenantsFor(tx, organizationId, { known, tenants });
    await lockUnit(tx, organizationId, unitId);
    const leases = await tx.lease.findMany({
      where: { organizationId, unitId, status: { not: 'DRAFT' } },
      orderBy: { startDate: 'asc' },
      select: {
        ...stayLease,
        tenants: {
          orderBy: { isPrimary: 'desc' },
          select: { ...onLease.select, tenant: { select: { name: true } } },
        },
      },
    });
    const until = leftOn ?? endDate;
    const lived = leases.filter((lease) => !neverStarted(lease));
    for (const lease of lived) {
      const last = runsThrough(lease, nextStart({ ...lease, unit: { leases } }));
      // One can move out on the day the next one moves in.
      if (lease.startDate >= until || (last && last <= startDate)) continue;
      const whose = lease.tenants[0] ? `${lease.tenants[0].tenant.name}’s` : 'Another';
      throw new LeaseServiceError(
        last
          ? `${whose} lease ran from ${formatDate(lease.startDate)} to ${formatDate(last)}.`
          : `${whose} lease runs since ${formatDate(lease.startDate)}.`,
        startDate >= lease.startDate ? 'startDate' : leftOn ? 'leftOn' : 'endDate',
      );
    }
    const next = lived.find((lease) => lease.startDate >= until);
    // Whoever has the next lease as well did not move out in between.
    const stayed =
      next &&
      goOnTogether({ tenants: people.all.map(asOnLease) }, next) &&
      (!leftOn || leftOn >= dayBefore(next.startDate));
    const { id: leaseId } = await tx.lease.create({
      data: {
        ...{ organizationId, unitId, startDate, endDate, monthlyRent },
        term: until > endDate ? 'FIXED_THEN_MONTHLY' : 'FIXED',
        moveOutDate: stayed ? null : until,
        chargedFrom: monthStart(addMonths(monthKey(until), 1)),
        deposit: '0.00',
        status: 'ENDED',
        eSignStatus: 'SIGNED_ELSEWHERE',
      },
      select: { id: true },
    });
    await putOn(tx, organizationId, leaseId, people.all);
    await recordLeaseEvents(tx, organizationId, leaseId, [
      { kind: 'CREATED', actorName, message: 'Past lease added' },
    ]);
    return { leaseId, tenants: people.typed };
  });
}

/** Entered with its papers: one that was written here has a draft. One that is over never asked for money. */
const own = (organizationId: string, leaseId: string) =>
  ({
    ...{ id: leaseId, organizationId, eSignStatus: 'SIGNED_ELSEWHERE', draft: null },
    OR: [{ status: 'ACTIVE' }, { status: 'ENDED', charges: { none: {} } }],
  }) satisfies Prisma.LeaseWhereInput;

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
      autopayRuns: { none: {} },
      offers: { none: {} },
      documents: { every: { agreementFiles: { none: {} } } },
      // Opening the page of the move-in makes a report. Nothing is lost with an empty one.
      conditionReports: { every: { rooms: { every: { entries: { none: {} } } } } },
      depositReturn: null,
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
 * The tenants who are here only because of this lease, also those who left it. A login they have been
 * sent and never used goes with them; whoever has chosen a password keeps it.
 */
export const leavingWith = (
  organizationId: string,
  leaseId: string,
  client: PrismaClient | Prisma.TransactionClient = db,
): Promise<{ id: string; userId: string | null }[]> =>
  client.tenant.findMany({
    where: {
      organizationId,
      leases: { every: { leaseId } },
      formerLeases: { every: { leaseId } },
      AND: [
        { OR: [{ leases: { some: { leaseId } } }, { formerLeases: { some: { leaseId } } }] },
        {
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
        },
      ],
      leaseEvents: { every: { leaseId } },
      notes: { none: {} },
      conversations: { none: {} },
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
    now = new Date(),
    removeBytes,
  }: Options & { removeBytes?: (storageKey: string) => Promise<void> } = {},
): Promise<{ unitId: string; propertyId: string }> {
  const { storageKeys, ...removed } = await client.$transaction(async (tx) => {
    await lockTenantContacts(tx, organizationId);
    const lease = await tx.lease.findFirst({
      where: { id: leaseId, organizationId },
      select: {
        unitId: true,
        status: true,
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
      WHERE t."organizationId" = ${organizationId} AND t.id IN (
        SELECT "tenantId" FROM "LeaseTenant" WHERE "leaseId" = ${leaseId}
        UNION SELECT "tenantId" FROM "FormerTenant" WHERE "leaseId" = ${leaseId}
      )
      FOR UPDATE OF login`;
    const people = await leavingWith(organizationId, leaseId, tx);
    const where = { organizationId, leaseId };
    const files = await tx.document.findMany({ where, select: { storageKey: true } });
    const ofRules = await takeRulesFrom(tx, organizationId, leaseId);
    await tx.document.deleteMany({ where });
    // The fee for a returned payment names that payment.
    await tx.charge.deleteMany({ where });
    await tx.payment.deleteMany({ where });
    const { count } = await tx.lease.deleteMany({ where: own(organizationId, leaseId) });
    if (count !== 1) throw new LeaseServiceError('This lease was removed already.');
    await tx.tenant.deleteMany({
      where: { organizationId, id: { in: people.map(({ id }) => id) } },
    });
    await tx.user.deleteMany({
      where: { organizationId, id: { in: people.flatMap(({ userId }) => userId ?? []) } },
    });
    // One that was over when it was added says nothing about the home today.
    const others =
      lease.status !== 'ACTIVE' ||
      (await tx.lease.count({ where: { organizationId, unitId, status: 'ACTIVE' } }));
    if (!others)
      await tx.unit.updateMany({
        where: { id: unitId, organizationId },
        data: { status: 'VACANT' },
      });
    return {
      unitId,
      propertyId: lease.unit.propertyId,
      storageKeys: [...files.map(({ storageKey }) => storageKey), ...ofRules],
    };
  });
  // The lease before it goes on where this one had taken over.
  await ensureRentCharges(organizationId, now, client);
  await removeStored(storageKeys, removeBytes);
  return removed;
}
