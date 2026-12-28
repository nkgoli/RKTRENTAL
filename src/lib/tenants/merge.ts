import type { Prisma, PrismaClient } from '@prisma/client';
import { followContactEmail } from '@/lib/auth/accounts';
import { db } from '@/lib/db/client';
import { collided } from '@/lib/db/collided';
import { homeName } from '@/lib/homes/plan';
import { refreshLeaseTerms } from '@/lib/lease-create/lease-terms';
import { recordLeaseEvents } from '@/lib/leases/events';
import { keepSignatures } from '@/lib/leases/terms';
import { lock, ONE_AT_A_TIME } from '@/lib/ledger/store';
import { lockTalks, mergeTalks } from '@/lib/messages/merge';
import { lockTenantContacts } from './identity';
import { leftOver, looksLike, mergedDetails, mergedLogin, signsAnew } from './merged';
import { endLogin } from './removal';
import { signInAs } from './service';

/**
 * Somebody who was added twice becomes one tenant: they go by the entry that is chosen, and everything
 * either had is theirs. Signed records name one of the two for good, so that one stays underneath.
 */

type Tx = Prisma.TransactionClient;
type Editor = { organizationId: string; name: string };
type Options = {
  client?: PrismaClient;
  now?: Date;
  /** Whoever does it may know how rent is paid. */
  money: boolean;
};
export type Merged =
  { saved: true; tenantId: string } | { problems: { into?: string }; message?: string };

const GONE = 'This tenant was deleted.';

const entry = {
  ...{ id: true, name: true, email: true, phone: true, createdAt: true },
  emergencyContactName: true,
  emergencyContactPhone: true,
  emergencyContactRelationship: true,
  emailRemindersEnabled: true,
  smsRemindersEnabled: true,
  user: { select: { id: true, passwordHash: true, emailNotificationsEnabled: true } },
  _count: { select: { agreementParties: true } },
} as const satisfies Prisma.TenantSelect;
type Entry = Prisma.TenantGetPayload<{ select: typeof entry }>;
/** The row that is left, and the one that is deleted. */
type Pair = { stays: string; goes: string };

const unique = (ids: readonly string[]) => [...new Set(ids)].sort();

/** Whoever changes something of theirs waits until this is through, always in the same order. */
async function hold(tx: Tx, organizationId: string, ids: string[]): Promise<void> {
  await lockTenantContacts(tx, organizationId);
  const theirs = { organizationId, tenantId: { in: ids } };
  const lease = { select: { lease: { select: { id: true, unitId: true } } } } as const;
  const on = [
    ...(await tx.leaseTenant.findMany({ where: theirs, ...lease })),
    ...(await tx.formerTenant.findMany({ where: theirs, ...lease })),
  ].map((one) => one.lease);
  const paying = unique(
    (await tx.autopay.findMany({ where: theirs, select: { unitId: true } })).map(
      ({ unitId }) => unitId,
    ),
  );
  const homes = unique([...on.map(({ unitId }) => unitId), ...paying]);
  await tx.$queryRaw`SELECT 1 FROM "Unit" WHERE id = ANY(${homes}) ORDER BY id FOR NO KEY UPDATE`;
  for (const unitId of paying)
    for (const tenantId of unique(ids)) await lock(tx, `autopay:${tenantId}:${unitId}`);
  const leases = unique(on.map(({ id }) => id));
  await tx.$queryRaw`SELECT 1 FROM "Lease" WHERE id = ANY(${leases}) ORDER BY id FOR NO KEY UPDATE`;
  await lockTalks(tx, organizationId, ids);
  await tx.$queryRaw`SELECT 1 FROM "Tenant" WHERE id = ANY(${ids}) AND "organizationId" = ${organizationId} ORDER BY id FOR UPDATE`;
}

/** The earlier of two days, where nothing means from the start on. */
const earliest = (days: readonly (Date | null)[]): Date | null =>
  days.some((day) => !day) ? null : new Date(Math.min(...days.map((day) => day!.getTime())));

/** Every lease that either was on. Whoever is on one now has never left it. */
async function mergeLeases(tx: Tx, organizationId: string, { stays, goes }: Pair) {
  const where = { organizationId, tenantId: { in: [stays, goes] } };
  const now = await tx.leaseTenant.findMany({ where });
  const former = await tx.formerTenant.findMany({ where });
  const theirs = [...now, ...former].filter(({ tenantId }) => tenantId === goes);
  for (const leaseId of unique(theirs.map((one) => one.leaseId))) {
    const here = now.filter((one) => one.leaseId === leaseId);
    const left = former.filter((one) => one.leaseId === leaseId);
    const [last] = left.toSorted((a, b) => b.leftOn.getTime() - a.leftOn.getTime());
    const all = [...here, ...left];
    const its = {
      ...{ organizationId, leaseId, tenantId: stays },
      isPrimary: (here.length ? here : left).some(({ isPrimary }) => isPrimary),
      joinedOn: earliest(all.map(({ joinedOn }) => joinedOn)),
      addedAt: earliest(all.map(({ addedAt }) => addedAt)),
    };
    await tx.leaseTenant.deleteMany({ where: { ...where, leaseId } });
    await tx.formerTenant.deleteMany({ where: { ...where, leaseId } });
    if (here.length) await tx.leaseTenant.create({ data: its });
    else
      await tx.formerTenant.create({
        data: { ...its, leftOn: last.leftOn, createdAt: last.createdAt },
      });
  }
}

/** A lease that is still being written knows its people by their ids as well. */
async function mergeDrafts(tx: Tx, organizationId: string, { stays, goes }: Pair) {
  const drafts = await tx.leaseDraft.findMany({
    where: { organizationId, data: { path: ['draft', 'tenantIds'], array_contains: [goes] } },
    select: { leaseId: true, data: true },
  });
  const swap = (id: string) => (id === goes ? stays : id);
  for (const { leaseId, data } of drafts) {
    const { draft, ...rest } = data as {
      draft: { tenantIds: string[]; primaryTenantId?: string };
    } & Prisma.JsonObject;
    const people = {
      tenantIds: [...new Set(draft.tenantIds.map(swap))],
      ...(draft.primaryTenantId && { primaryTenantId: swap(draft.primaryTenantId) }),
    };
    await tx.leaseDraft.update({
      where: { leaseId },
      data: { data: { ...rest, draft: { ...draft, ...people } } },
    });
  }
}

const paid = {
  include: {
    unit: { include: { property: true } },
    runs: { include: { payment: { select: { id: true } } } },
  },
} as const satisfies Prisma.AutopayDefaultArgs;
type Autopay = Prisma.AutopayGetPayload<typeof paid>;
type TwoAutopays = { own?: Autopay; theirs: Autopay };

/** The autopay of the entry that goes, each with the one that stays has for the same home. */
async function autopaysOf(tx: Tx, organizationId: string, { stays, goes }: Pair) {
  const all = await tx.autopay.findMany({
    where: { organizationId, tenantId: { in: [stays, goes] } },
    ...paid,
  });
  return all
    .filter(({ tenantId }) => tenantId === goes)
    .map((theirs): TwoAutopays => {
      const own = all.find(
        ({ tenantId, unitId }) => tenantId === stays && unitId === theirs.unitId,
      );
      return { own, theirs };
    });
}

/** One home has one autopay: the one that is on. What the other has paid goes to it. */
async function mergeAutopay(tx: Tx, { stays }: Pair, { own, theirs }: TwoAutopays) {
  const kept = own && (theirs.stoppedAt || !own.stoppedAt) ? own : theirs;
  const dropped = own && (kept === own ? theirs : own);
  for (const { id, leaseId, dueDate, payment } of dropped?.runs ?? []) {
    const same = kept.runs.find(
      (run) => run.leaseId === leaseId && run.dueDate.getTime() === dueDate.getTime(),
    );
    if (same && (!payment || same.payment)) {
      // It has one for that rent already. The payment stays on the ledger, as any other.
      if (payment)
        await tx.payment.update({ where: { id: payment.id }, data: { autopayRunId: null } });
      continue;
    }
    if (same) await tx.autopayRun.delete({ where: { id: same.id } });
    await tx.autopayRun.update({ where: { id }, data: { autopayId: kept.id } });
  }
  if (dropped) await tx.autopay.delete({ where: { id: dropped.id } });
  if (kept.tenantId !== stays)
    await tx.autopay.update({ where: { id: kept.id }, data: { tenantId: stays } });
}

/** They have one login. What the other did in their name is theirs. */
async function mergeLogins(
  tx: Tx,
  organizationId: string,
  { stays, goes }: Pair,
  [into, from]: readonly [Entry['user'], Entry['user']],
) {
  const kept = mergedLogin(into, from);
  if (!kept) return;
  await tx.tenant.updateMany({
    where: { organizationId, id: { in: [stays, goes] } },
    data: { userId: null },
  });
  await tx.tenant.update({ where: { id: stays }, data: { userId: kept.id } });
  const other = kept === into ? from : into;
  if (!other) return;
  await tx.maintenanceEvent.updateMany({
    where: { organizationId, actorId: other.id },
    data: { actorId: kept.id },
  });
  // Any other change of a login would sign them out.
  if (!other.emailNotificationsEnabled)
    await tx.$executeRaw`UPDATE "User" SET "emailNotificationsEnabled" = false WHERE id = ${kept.id}`;
  await endLogin(tx, organizationId, other.id);
}

async function merge(
  tx: Tx,
  { organizationId, name: editor }: Editor,
  id: string,
  intoId: string,
  { now, money }: { now: Date; money: boolean },
): Promise<Merged> {
  await hold(tx, organizationId, [id, intoId]);
  const read = (one: string) =>
    tx.tenant.findFirst({ where: { id: one, organizationId }, select: entry });
  const from = await read(id);
  const into = await read(intoId);
  if (!from) return { problems: {}, message: GONE };
  if (!into) return { problems: { into: GONE } };
  const isSigned = from._count.agreementParties > 0;
  if (isSigned && into._count.agreementParties > 0)
    return { problems: { into: 'Both were sent a lease to sign, so both stay on record.' } };
  const pair = isSigned ? { stays: id, goes: intoId } : { stays: intoId, goes: id };
  const { stays, goes } = pair;

  const autopays = await autopaysOf(tx, organizationId, pair);
  const twice = autopays.find(({ own, theirs }) => own && !own.stoppedAt && !theirs.stoppedAt);
  if (twice) {
    const said = `Both have autopay on for ${homeName(twice.theirs.unit)}. Turn one off first.`;
    return { problems: { into: money ? said : 'Only a manager can merge these two.' } };
  }

  // The same person is on every lease as before, so what was signed for it stays signed.
  await keepSignatures(tx, true);
  const leases = await tx.lease.findMany({
    where: { organizationId, tenants: { some: { tenantId: { in: [id, intoId] } } } },
    orderBy: { id: 'asc' },
    select: { id: true, eSignStatus: true, tenants: { select: { tenantId: true } } },
  });
  await mergeLeases(tx, organizationId, pair);
  await mergeDrafts(tx, organizationId, pair);
  await keepSignatures(tx, false);

  const move = { where: { organizationId, tenantId: goes }, data: { tenantId: stays } };
  await tx.tenantNote.updateMany(move);
  await tx.leaseEvent.updateMany(move);
  await tx.maintenanceRequest.updateMany(move);
  await tx.paymentMethod.updateMany(move);
  await tx.paymentReminderAttempt.updateMany(move);
  await tx.application.updateMany({
    where: { organizationId, promotedTenantId: goes },
    data: { promotedTenantId: stays },
  });
  await tx.conditionEntry.updateMany({
    where: { organizationId, side: 'TENANT', byId: goes },
    data: { byId: stays },
  });
  for (const two of autopays) await mergeAutopay(tx, pair, two);
  await mergeTalks(tx, organizationId, pair);
  await mergeLogins(tx, organizationId, pair, [into.user, from.user]);

  const details = mergedDetails(into, from);
  await tx.tenant.update({
    where: { id: stays },
    data: {
      ...details,
      // Whoever turned them off once doesn't get them again. A yes to texts was for one number.
      emailRemindersEnabled: into.emailRemindersEnabled && from.emailRemindersEnabled,
      smsRemindersEnabled: (into.phone ? into : from).smsRemindersEnabled,
      createdAt: new Date(Math.min(into.createdAt.getTime(), from.createdAt.getTime())),
    },
  });
  await tx.tenantNote.create({
    data: {
      ...{ organizationId, tenantId: stays, authorName: editor, createdAt: now },
      body: `Merged with ${leftOver(details, from)}`,
    },
  });
  // Nothing of theirs may be left that would be deleted along.
  await tx.tenant.delete({
    where: {
      id: goes,
      ...{ leases: { none: {} }, formerLeases: { none: {} }, notes: { none: {} } },
      ...{ paymentMethods: { none: {} }, autopays: { none: {} }, conversations: { none: {} } },
    },
  });
  await followContactEmail(tx, organizationId, stays);
  await signInAs(tx, organizationId, stays, details.name);
  for (const { id: leaseId, eSignStatus, tenants } of leases) {
    if (eSignStatus !== 'SIGNED') await refreshLeaseTerms(tx, organizationId, leaseId);
    if (from.name !== into.name && tenants.some(({ tenantId }) => tenantId === id))
      await recordLeaseEvents(tx, organizationId, leaseId, [
        { kind: 'NOTE', actorName: editor, message: `${from.name} is now ${into.name}` },
      ]);
  }
  return { saved: true, tenantId: stays };
}

/** Makes one tenant of two. It can't be undone. */
export async function mergeTenant(
  editor: Editor,
  id: string,
  intoId: string,
  { client = db, now = new Date(), money }: Options,
): Promise<Merged> {
  if (!intoId || intoId === id) return { problems: { into: 'Choose a tenant.' } };
  for (let tries = 1; ; tries += 1)
    try {
      return await client.$transaction(
        (tx) => merge(tx, editor, id, intoId, { now, money }),
        ONE_AT_A_TIME,
      );
    } catch (error) {
      // Something else was written about one of them at that very moment.
      if (tries === 3 || !collided(error)) throw error;
    }
}

export type MergeChoice = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  /** Where they live, or lived last. */
  home: string | null;
  /** What they sign in with. */
  login: string | null;
  /** It looks like the same person. */
  same: boolean;
  /** Something that waits for signatures would have to be sent again. */
  signsAnew: boolean;
};
export type MergeChoices = {
  /** What the one who is to be merged signs in with. */
  login: string | null;
  others: MergeChoice[];
};

const at = {
  select: {
    lease: {
      select: {
        startDate: true,
        unit: {
          select: { number: true, isImplicit: true, property: { select: { name: true } } },
        },
      },
    },
  },
} as const;

/** Every other tenant that one can be merged with. */
export async function mergeChoices(
  organizationId: string,
  tenantId: string,
  client: PrismaClient = db,
): Promise<MergeChoices | null> {
  const open = {
    ...{ supersededAt: null, signedAt: null },
    lease: { status: { in: ['DRAFT', 'ACTIVE'] } },
  } satisfies Prisma.LeaseAgreementWhereInput;
  const rows = await client.tenant.findMany({
    where: { organizationId },
    orderBy: { id: 'asc' },
    select: {
      ...{ id: true, name: true, email: true, phone: true },
      user: { select: { id: true, email: true, passwordHash: true } },
      ...{ leases: at, formerLeases: at },
      agreementParties: { where: { agreement: open }, select: { id: true }, take: 1 },
    },
  });
  const all = rows.map(({ agreementParties, leases, formerLeases, ...tenant }) => {
    const [last] = [...leases, ...formerLeases].sort(
      (a, b) => b.lease.startDate.getTime() - a.lease.startDate.getTime(),
    );
    const home = last ? homeName(last.lease.unit) : null;
    return { ...tenant, home, waits: agreementParties.length > 0 };
  });
  const from = all.find(({ id }) => id === tenantId);
  if (!from) return null;
  const login = ({ user }: Pick<typeof from, 'user'>) => (user?.passwordHash ? user.email : null);
  return {
    login: login(from),
    others: all
      .filter((one) => one !== from)
      .map((one) => ({
        ...{ id: one.id, name: one.name, email: one.email, phone: one.phone, home: one.home },
        ...{ login: login(one), same: looksLike(one, from), signsAnew: signsAnew(one, from) },
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
}
