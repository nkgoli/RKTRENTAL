import type { Prisma, PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { onlyOccupants } from '@/lib/lease-create/format';
import { refreshLeaseTerms } from '@/lib/lease-create/lease-terms';
import { homeLeases, lockLedger, ONE_AT_A_TIME } from '@/lib/ledger/store';
import { formatDate } from '@/lib/properties/format';
import { tenantsFor, type AddedTenant } from './bring-in';
import type { NewTenant } from './bring-in-fields';
import { utcDay } from './close';
import { agreementText, dateInput } from './core';
import {
  activeLeases,
  hasStarted,
  isTakenOver,
  joinedLater,
  nextStart,
  runsThrough,
} from './current';
import { LeaseServiceError } from './error';
import { recordLeaseEvents } from './events';
import { staleFor, type PeopleView, type Under } from './people-fields';
import { lockUnit } from './service';
import { stayWith } from './tenancy';
import { keepSignatures } from './terms';

/**
 * Who is on a lease, changed by hand while it goes on: somebody moves in with the others or out before
 * them, was entered by mistake, or comes back. The rent stays with the lease, so nothing on its ledger
 * changes. What was signed stays signed where both sides agreed in writing.
 */

type Tx = Prisma.TransactionClient;
type Client = PrismaClient | Tx;

export type PeopleOptions = {
  client?: PrismaClient;
  now?: Date;
  actorName?: string | null;
  /** What becomes of the signatures under it. With `ask`, whoever saves it has to say so first. */
  signatures?: 'keep' | 'again' | 'ask';
  /** The same on the lease that follows for these people, as long as it hasn't begun. */
  next?: boolean;
};

const named = { include: { tenant: { select: { name: true } } } };
const withPeople = {
  tenants: {
    ...named,
    orderBy: [{ isPrimary: 'desc' }, { tenant: { name: 'asc' } }, { tenantId: 'asc' }],
  },
  formerTenants: named,
  agreements: {
    where: { supersededAt: null },
    orderBy: { version: 'desc' },
    take: 1,
    select: { parties: { where: { role: 'TENANT' }, select: { tenantId: true } } },
  },
  unit: { select: { leases: homeLeases } },
} satisfies Prisma.LeaseInclude;
type Held = Prisma.LeaseGetPayload<{
  include: typeof withPeople;
  omit: typeof agreementText;
}>;
type Entry = Pick<Held['tenants'][number], 'isPrimary' | 'joinedOn' | 'addedAt'>;

const gone = () => new LeaseServiceError('This has changed. Reload the page.');

async function read(tx: Client, organizationId: string, id: string): Promise<Held> {
  const lease = await tx.lease.findFirst({
    where: { id, organizationId, status: 'ACTIVE' },
    omit: agreementText,
    include: withPeople,
  });
  if (!lease) throw gone();
  return lease;
}

/** The lease with its home. Nobody else signs, changes or charges it until this is done. */
async function hold(tx: Tx, organizationId: string, leaseId: string): Promise<Held> {
  const where = { id: leaseId, organizationId };
  const home = await tx.lease.findFirst({ where, select: { unitId: true } });
  if (!home) throw gone();
  await lockUnit(tx, organizationId, home.unitId);
  await lockLedger(tx, organizationId, leaseId);
  return read(tx, organizationId, leaseId);
}

const isPerson =
  (id: string) =>
  ({ tenantId }: { tenantId: string }) =>
    tenantId === id;

/** The leases that already follow for the same people. They sign those before they begin. */
async function comingUp(tx: Client, lease: Held, now: Date): Promise<Held[]> {
  const later = stayWith(lease.unit.leases, lease.id).filter(
    ({ status, startDate }) =>
      status === 'ACTIVE' && startDate > lease.startDate && !hasStarted({ startDate }, now),
  );
  const leases: Held[] = [];
  for (const { id } of later) leases.push(await read(tx, lease.organizationId, id));
  return leases;
}

const idsOf = (people: readonly { tenantId: string }[]) => people.map(({ tenantId }) => tenantId);

/**
 * Who is on a lease and what is signed under it. One that is over isn't signed again: a change there
 * only puts right who was on it.
 */
function under({ tenants, eSignStatus, agreements: [copy], ...lease }: Held, now: Date): Under {
  const isSent = eSignStatus === 'SENT' || eSignStatus === 'PARTIALLY_SIGNED';
  const isSigned = eSignStatus === 'SIGNED' && Boolean(copy) && !isTakenOver(lease, now);
  return {
    people: idsOf(tenants),
    signing: isSigned ? 'signed' : isSent ? 'sent' : null,
    signers: copy?.parties.flatMap(({ tenantId }) => tenantId ?? []) ?? [],
  };
}

/**
 * Changes who is on a lease, with the signatures under it or without them, and says what became of
 * those. Nobody is asked where its signed copy names the same people afterwards.
 */
async function write(
  tx: Tx,
  lease: Held,
  people: string[],
  words: string,
  { signatures = 'again', actorName, now = new Date() }: PeopleOptions,
  run: (where: { organizationId: string; leaseId: string }) => Promise<unknown>,
): Promise<void> {
  const { organizationId, id: leaseId } = lease;
  const asks = staleFor(under(lease, now), people) === 'signed';
  if (asks && signatures === 'ask') throw new LeaseServiceError('Choose one.', 'signatures');
  // One marked signed without a record of it has nothing that could be signed again.
  const keeps = lease.eSignStatus === 'SIGNED' && (!asks || signatures === 'keep');

  if (keeps) await keepSignatures(tx, true);
  await run({ organizationId, leaseId });
  await settle(tx, { organizationId, leaseId });
  if (keeps) await keepSignatures(tx, false);
  else await refreshLeaseTerms(tx, organizationId, leaseId);
  const signing = asks ? [keeps ? 'Signatures kept' : 'To be signed again'] : [];
  await recordLeaseEvents(tx, organizationId, leaseId, [
    { kind: 'NOTE', actorName, message: [words, ...signing].join(' · ') },
  ]);
}

/** One of them is the primary tenant, and somebody was there from the first day on. */
async function settle(tx: Tx, where: { organizationId: string; leaseId: string }): Promise<void> {
  const people = await tx.leaseTenant.findMany({
    where,
    orderBy: [
      { isPrimary: 'desc' },
      { joinedOn: { sort: 'asc', nulls: 'first' } },
      { tenant: { name: 'asc' } },
      { tenantId: 'asc' },
    ],
  });
  if (!people[0].isPrimary) {
    const { tenantId } = people[0];
    await tx.leaseTenant.updateMany({ where: { ...where, tenantId }, data: { isPrimary: true } });
  }
  const days = people.map(({ joinedOn }) => joinedOn?.getTime() ?? 0);
  const [first] = days.toSorted((a, b) => a - b);
  if (first && !(await tx.formerTenant.count({ where: { ...where, joinedOn: null } })))
    await tx.leaseTenant.updateMany({
      where: { ...where, joinedOn: new Date(first) },
      data: { joinedOn: null },
    });
}

/** Whoever has left doesn't pay any more, unless they are on the next lease of this home. */
async function stopAutopay(
  tx: Tx,
  { organizationId, unitId }: Held,
  tenantId: string,
  now: Date,
): Promise<void> {
  const own = await tx.lease.findMany({
    where: { organizationId, unitId, status: 'ACTIVE', tenants: { some: { tenantId } } },
    select: { startDate: true, unit: { select: { leases: activeLeases } } },
  });
  if (own.some((lease) => !isTakenOver(lease, now))) return;
  await tx.autopay.updateMany({
    where: { organizationId, unitId, tenantId, stoppedAt: null },
    data: { stoppedAt: now },
  });
}

/** The first day somebody lived there under a lease. */
const movedIn = (person: Pick<Entry, 'joinedOn'>, lease: Pick<Held, 'startDate'>): Date =>
  joinedLater(person, lease) ?? lease.startDate;

/** The day somebody moved in as it is stored: nothing for the day the lease began. */
function joinedDay(lease: Held, day: Date, until: Date | null): Date | null {
  if (day < lease.startDate)
    throw new LeaseServiceError('This is before the lease started.', 'joined');
  if (until && day > until)
    throw new LeaseServiceError(`Choose ${formatDate(until)} or an earlier day.`, 'joined');
  return day > lease.startDate ? day : null;
}

/**
 * The last day somebody can move in or out under a lease; null while nothing ends it. Where nobody else
 * has taken over, they still live there after its end date.
 */
function lastDayOf(lease: Held, now: Date): Date | null {
  const next = nextStart(lease);
  const until = runsThrough(lease, next);
  const goesOn = !next || !hasStarted({ startDate: next }, now);
  return until && goesOn && until < utcDay(now) ? utcDay(now) : until;
}

function assertLeft(lease: Held, from: Date, left: Date, now: Date): void {
  if (left > utcDay(now)) throw new LeaseServiceError('Choose today or an earlier day.', 'left');
  const until = lastDayOf(lease, now);
  if (until && left > until)
    throw new LeaseServiceError(`Choose ${formatDate(until)} or an earlier day.`, 'left');
  if (left < from)
    throw new LeaseServiceError(
      from > lease.startDate
        ? 'This is before they moved in.'
        : 'This is before the lease started.',
      'left',
    );
}

/** Puts somebody on a lease. Whoever is its tenant isn't one of its other occupants. */
function putOn(
  tx: Tx,
  lease: Held,
  { id: tenantId, name }: { id: string; name: string },
  { isPrimary, joinedOn, addedAt }: Entry,
  words: string,
  options: PeopleOptions,
  then: (where: { organizationId: string; leaseId: string }) => Promise<unknown> = async () => {},
): Promise<void> {
  const people = [...idsOf(lease.tenants), tenantId];
  const others = lease.occupants && (onlyOccupants(lease.occupants, name) || null);
  return write(tx, lease, people, words, options, async (where) => {
    if (isPrimary) await tx.leaseTenant.updateMany({ where, data: { isPrimary: false } });
    await tx.leaseTenant.create({ data: { ...where, tenantId, isPrimary, joinedOn, addedAt } });
    if (others !== lease.occupants)
      await tx.lease.updateMany({
        where: { id: where.leaseId, organizationId: where.organizationId },
        data: { occupants: others },
      });
    await then(where);
  });
}

/** Puts somebody on the leases that follow, from their first day on. */
async function putOnNext(
  tx: Tx,
  lease: Held,
  person: { id: string; name: string },
  options: PeopleOptions,
): Promise<void> {
  const { now = new Date() } = options;
  const entry = { isPrimary: false, joinedOn: null, addedAt: now };
  for (const later of await comingUp(tx, lease, now))
    if (!later.tenants.some(isPerson(person.id)))
      await putOn(tx, later, person, entry, `${person.name} added`, options);
}

/** Takes somebody off a lease. Not the only one on it: nobody would be left to live there. */
function takeOff(
  tx: Tx,
  lease: Held,
  tenantId: string,
  words: string,
  options: PeopleOptions,
  then: (where: { organizationId: string; leaseId: string }) => Promise<unknown> = async () => {},
): Promise<void> {
  const others = idsOf(lease.tenants).filter((id) => id !== tenantId);
  return write(tx, lease, others, words, options, async (where) => {
    await tx.leaseTenant.deleteMany({ where: { ...where, tenantId } });
    await then(where);
  });
}

/** Takes somebody off the leases that follow, besides those that are theirs alone. */
async function takeOffNext(
  tx: Tx,
  lease: Held,
  { id, name }: { id: string; name: string },
  options: PeopleOptions,
): Promise<void> {
  for (const later of await comingUp(tx, lease, options.now ?? new Date()))
    if (later.tenants.some(isPerson(id)) && later.tenants.length > 1)
      await takeOff(tx, later, id, `${name} removed`, options);
}

/** Somebody on the lease besides others. */
function besides(lease: Held, tenantId: string): Held['tenants'][number] {
  const person = lease.tenants.find(isPerson(tenantId));
  if (!person) throw gone();
  if (lease.tenants.length === 1)
    throw new LeaseServiceError(`${person.tenant.name} is the only tenant. End the lease instead.`);
  return person;
}

const change = <T>({ client = db }: PeopleOptions, run: (tx: Tx) => Promise<T>): Promise<T> =>
  client.$transaction(run, ONE_AT_A_TIME);

/** Somebody moves in with the others: a tenant there is, or one that was typed in. */
export function addPerson(
  organizationId: string,
  leaseId: string,
  { known, person, joined }: { known?: string; person?: NewTenant; joined?: Date },
  options: PeopleOptions = {},
): Promise<AddedTenant> {
  const { now = new Date(), next } = options;
  return change(options, async (tx) => {
    const {
      all: [added],
    } = await tenantsFor(tx, organizationId, {
      known: known ? [known] : [],
      tenants: person ? [person] : [],
    });
    if (!added) throw gone();
    const lease = await hold(tx, organizationId, leaseId);
    if (lease.tenants.some(isPerson(added.id)))
      throw new LeaseServiceError(`${added.name} is on it already.`, person && 'name0');
    // Before it begins, they move in together unless it says otherwise.
    const day = joined ?? (hasStarted(lease, now) ? utcDay(now) : lease.startDate);
    const joinedOn = joinedDay(lease, day, lastDayOf(lease, now));
    const words = `${added.name} added${joinedOn ? ` from ${formatDate(joinedOn)}` : ''}`;
    await putOn(tx, lease, added, { isPrimary: false, joinedOn, addedAt: now }, words, options);
    if (next) await putOnNext(tx, lease, added, options);
    return added;
  });
}

/** Somebody moved out, and the lease goes on for the others. */
export const moveOut = (
  organizationId: string,
  leaseId: string,
  tenantId: string,
  left: Date,
  options: PeopleOptions = {},
): Promise<void> =>
  change(options, async (tx) => {
    const { now = new Date(), next } = options;
    const lease = await hold(tx, organizationId, leaseId);
    const { tenant, isPrimary, joinedOn, addedAt } = besides(lease, tenantId);
    if (!hasStarted(lease, now)) throw gone();
    assertLeft(lease, movedIn({ joinedOn }, lease), left, now);
    // Somebody who had left and come back was there from the first time on.
    const before = lease.formerTenants.find(isPerson(tenantId));
    const isFirst = !before || (joinedOn?.getTime() ?? 0) <= (before.joinedOn?.getTime() ?? 0);
    const since = isFirst ? { joinedOn, addedAt } : {};
    const words = `${tenant.name} moved out ${formatDate(left)}`;
    await takeOff(tx, lease, tenantId, words, options, (where) =>
      tx.formerTenant.upsert({
        where: { leaseId_tenantId: { leaseId, tenantId } },
        create: { ...where, tenantId, isPrimary, joinedOn, addedAt, leftOn: left, createdAt: now },
        update: { ...since, isPrimary, leftOn: left, createdAt: now },
      }),
    );
    if (next) await takeOffNext(tx, lease, { id: tenantId, name: tenant.name }, options);
    await stopAutopay(tx, lease, tenantId, now);
  });

/** Somebody was entered by mistake. They stay a tenant, and what they paid stays on the ledger. */
export const removePerson = (
  organizationId: string,
  leaseId: string,
  tenantId: string,
  options: PeopleOptions = {},
): Promise<void> =>
  change(options, async (tx) => {
    const { now = new Date(), next } = options;
    const lease = await hold(tx, organizationId, leaseId);
    const { tenant } = besides(lease, tenantId);
    await takeOff(tx, lease, tenantId, `${tenant.name} removed`, options);
    if (next) await takeOffNext(tx, lease, { id: tenantId, name: tenant.name }, options);
    await stopAutopay(tx, lease, tenantId, now);
  });

/** Somebody hasn't moved out after all. Their autopay stays off: only they turn it on. */
export const putBack = (
  organizationId: string,
  leaseId: string,
  tenantId: string,
  options: PeopleOptions = {},
): Promise<void> =>
  change(options, async (tx) => {
    const lease = await hold(tx, organizationId, leaseId);
    const former = lease.formerTenants.find(isPerson(tenantId));
    if (!former || lease.tenants.some(isPerson(tenantId))) throw gone();
    const person = { id: tenantId, name: former.tenant.name };
    const words = `Move-out of ${person.name} undone`;
    await putOn(tx, lease, person, former, words, options, (where) =>
      tx.formerTenant.deleteMany({ where: { ...where, tenantId } }),
    );
    if (options.next) await putOnNext(tx, lease, person, options);
  });

/** Whom to call first. It is the same person on the leases that follow. */
export const makePrimary = (
  organizationId: string,
  leaseId: string,
  tenantId: string,
  { actorName, now = new Date(), ...options }: Omit<PeopleOptions, 'signatures' | 'next'> = {},
): Promise<void> =>
  change(options, async (tx) => {
    const lease = await hold(tx, organizationId, leaseId);
    if (!lease.tenants.some(isPerson(tenantId))) throw gone();
    for (const { id, tenants } of [lease, ...(await comingUp(tx, lease, now))]) {
      const person = tenants.find(isPerson(tenantId));
      if (!person || person.isPrimary) continue;
      const where = { organizationId, leaseId: id };
      await tx.leaseTenant.updateMany({ where, data: { isPrimary: false } });
      await tx.leaseTenant.updateMany({ where: { ...where, tenantId }, data: { isPrimary: true } });
      await recordLeaseEvents(tx, organizationId, id, [
        { kind: 'NOTE', actorName, message: `Primary tenant: ${person.tenant.name}` },
      ]);
    }
  });

/** Somebody moved in or out on another day than it says. */
export const changeDays = (
  organizationId: string,
  leaseId: string,
  tenantId: string,
  { joined, left }: { joined?: Date; left?: Date },
  { actorName, now = new Date(), ...options }: Omit<PeopleOptions, 'signatures' | 'next'> = {},
): Promise<void> =>
  change(options, async (tx) => {
    const lease = await hold(tx, organizationId, leaseId);
    const person = lease.tenants.find(isPerson(tenantId));
    const former = person ? undefined : lease.formerTenants.find(isPerson(tenantId));
    const was = person ?? former;
    if (!was) throw gone();
    const from = joined ?? movedIn(was, lease);
    const leftOn = former && (left ?? former.leftOn);
    if (leftOn) assertLeft(lease, lease.startDate, leftOn, now);
    if (leftOn && from > leftOn)
      throw left
        ? new LeaseServiceError('This is before they moved in.', 'left')
        : new LeaseServiceError('This is after they moved out.', 'joined');
    const joinedOn = joinedDay(lease, from, leftOn ?? lastDayOf(lease, now));
    const others = [...lease.tenants, ...lease.formerTenants].filter((one) => one !== was);
    if (joinedOn && others.every((one) => joinedLater(one, lease)))
      throw new LeaseServiceError('Nobody else was there from the start.', 'joined');

    const where = { organizationId, leaseId, tenantId };
    if (former) await tx.formerTenant.updateMany({ where, data: { joinedOn, leftOn: leftOn! } });
    else await tx.leaseTenant.updateMany({ where, data: { joinedOn } });
    const moved = [
      ['moved in', movedIn(was, lease), from],
      ...(former ? [['moved out', former.leftOn, leftOn!] as const] : []),
    ] as const;
    const words = moved.flatMap(([what, before, after]) =>
      before.getTime() === after.getTime()
        ? []
        : `${was.tenant.name} ${what} ${formatDate(before)} → ${formatDate(after)}`,
    );
    if (words.length)
      await recordLeaseEvents(tx, organizationId, leaseId, [
        { kind: 'NOTE', actorName, message: words.join(' · ') },
      ]);
  });

export type OtherTenant = { id: string; name: string; email: string | null };

/** Every tenant who isn't on a lease, to be added to it. */
export const othersToAdd = (
  organizationId: string,
  leaseId: string,
  client: PrismaClient = db,
): Promise<OtherTenant[]> =>
  client.tenant.findMany({
    where: { organizationId, leases: { none: { leaseId } } },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
    select: { id: true, name: true, email: true },
  });

/** Everything the forms for the people of a lease go by. Null once it is over. */
export async function loadPeople(
  organizationId: string,
  leaseId: string,
  {
    client = db,
    now = new Date(),
    money,
  }: Pick<PeopleOptions, 'client' | 'now'> & { money: boolean },
): Promise<PeopleView | null> {
  const where = { id: leaseId, organizationId, status: 'ACTIVE' as const };
  if (!(await client.lease.count({ where }))) return null;
  const lease = await read(client, organizationId, leaseId);
  const here = idsOf(lease.tenants);
  // Whoever is back on it hasn't left.
  const former = lease.formerTenants.filter(({ tenantId }) => !here.includes(tenantId));
  const autopays = money
    ? await client.autopay.findMany({
        where: { organizationId, unitId: lease.unitId },
        select: { tenantId: true, stoppedAt: true },
      })
    : [];
  const last = lastDayOf(lease, now);
  return {
    ...under(lease, now),
    today: dateInput(now),
    start: dateInput(lease.startDate),
    last: last && dateInput(last),
    started: hasStarted(lease, now),
    renters: [
      ...lease.tenants.map((person) => ({ ...person, leftOn: null, createdAt: null })),
      ...former,
    ].map(({ tenantId, tenant, leftOn, createdAt, ...person }) => ({
      id: tenantId,
      name: tenant.name,
      since: dateInput(movedIn(person, lease)),
      left: leftOn && dateInput(leftOn),
      autopay: autopays.some(
        ({ tenantId: payer, stoppedAt }) =>
          payer === tenantId &&
          (createdAt ? Boolean(stoppedAt && stoppedAt >= createdAt) : !stoppedAt),
      ),
    })),
    later: (await comingUp(client, lease, now)).map((next) => under(next, now)),
  };
}
