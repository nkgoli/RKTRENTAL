import { isDeepStrictEqual } from 'node:util';
import { Prisma, type PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { comingDay } from '@/lib/homes/look';
import { byNumber, homeName, homeNames } from '@/lib/homes/plan';
import { moveDraft } from '@/lib/lease-create/drafts';
import { listText } from '@/lib/lease-create/format';
import { refreshLeaseTerms } from '@/lib/lease-create/lease-terms';
import { forHome } from '@/lib/lease-create/start';
import type { WizardDraft } from '@/lib/lease-create/types';
import { rentFrom, toCents, type Cents } from '@/lib/ledger/core';
import {
  homeLeases,
  lock,
  lockLedger,
  ONE_AT_A_TIME,
  postRent,
  rentSchedules,
} from '@/lib/ledger/store';
import { movePhotos } from '@/lib/maintenance/photos';
import { formatDate } from '@/lib/properties/format';
import { dateInput, renewedLeaseId } from './core';
import {
  currentLease,
  goesOn,
  goOnTogether,
  hasStarted,
  isTakenOver,
  lastDay,
  neverStarted,
  nextStart,
  onLease,
  runsThrough,
} from './current';
import { LeaseServiceError } from './error';
import { recordLeaseEvents } from './events';
import { addRentSince, fitRent } from './rent';
import { paidRent } from './service';
import { staysIn, stayWith } from './tenancy';
import { keepSignatures, owedToday } from './terms';

/**
 * A lease that was entered for the wrong home goes to the right one, with everything that came with it:
 * the leases before and after it for the same people, its files, money, repairs and autopay. Where the
 * tenants of the other home were entered for this one, both change places. The rent of everybody else in
 * the two homes follows, as if it had been so from the start. Tenants who really move get a new lease.
 */

type Tx = Prisma.TransactionClient;
type Client = PrismaClient | Tx;

const withPeople = {
  ...homeLeases.select,
  ...{ rentExtras: true, comingRent: true },
  ...{ unitId: true, monthlyRent: true, lateFee: true, graceDays: true },
  ...{ prorateLastMonth: true, monthlyFrom: true, eSignStatus: true },
  tenants: {
    select: { ...onLease.select, tenant: { select: { name: true } } },
    orderBy: [{ isPrimary: 'desc' }, { tenant: { name: 'asc' } }, { tenantId: 'asc' }],
  },
} as const satisfies Prisma.LeaseSelect;
const withLeases = {
  ...{ id: true, propertyId: true, number: true, isImplicit: true, status: true, listedRent: true },
  property: { select: { name: true, type: true, ownerId: true, archivedAt: true } },
  leases: { where: { status: { not: 'DRAFT' } }, select: withPeople },
} as const satisfies Prisma.UnitSelect;
type Home = Prisma.UnitGetPayload<{ select: typeof withLeases }>;
type Held = Home['leases'][number];

/** The leases of a stay, and where they go. */
type Move = { stay: readonly Held[]; from: Home; to: Home };

const changed = () => new LeaseServiceError('This has changed. Reload the page.');
const isOpen = ({ status, property }: Pick<Home, 'status' | 'property'>) =>
  status !== 'ARCHIVED' && !property.archivedAt;
const namesOn = ({ tenants }: Pick<Held, 'tenants'>) => tenants.map(({ tenant }) => tenant.name);

/** Everybody who has lived in a home, lease by lease, or is about to. */
const lived = ({ leases }: Home): Held[] => staysIn(leases).flat();

/** Whether the first of two leases still has the home when the other one begins. */
function overlap(before: Held, after: Held, next: Date | null, now: Date): boolean {
  const areActive = before.status === 'ACTIVE' && after.status === 'ACTIVE';
  // From month to month, it goes on until the next one takes over.
  const isOpenEnded = goesOn(before) && after.startDate > before.endDate;
  if (areActive && isOpenEnded && (goOnTogether(before, after) || !hasStarted(after, now)))
    return false;
  const last = runsThrough(before, next);
  // One can move out on the day the next one moves in.
  return !last || (areActive ? last >= after.startDate : last > after.startDate);
}

/** The leases of a home that keep a stay from being there, too. */
const inTheWay = (stay: readonly Held[], others: readonly Held[], now: Date): Held[] =>
  others.filter((other) =>
    stay.some((lease) => {
      const isLater = other.startDate < lease.startDate;
      const [before, after, leases] = isLater ? [other, lease, others] : [lease, other, stay];
      return overlap(before, after, nextStart({ ...before, unit: { leases } }), now);
    }),
  );

function refusal(leases: readonly Held[], now: Date): string {
  const lease = leases.findLast(({ status }) => status === 'ACTIVE') ?? leases.at(-1)!;
  const [name = 'Somebody else'] = namesOn(lease);
  const start = formatDate(lease.startDate);
  return lease.status === 'ACTIVE'
    ? `${name} has a lease here ${hasStarted(lease, now) ? 'since' : 'from'} ${start}.`
    : `${name} lived here from ${start} to ${formatDate(lastDay(lease))}.`;
}

/** What it takes to bring a stay to another home, or why that can't be. */
function planMove(
  stay: readonly Held[],
  from: Home,
  to: Home,
  now: Date,
): { moves: Move[]; problem: string | null } {
  const own = { stay, from, to };
  const [here, there] = [lived(from), lived(to)];
  const blocked = inTheWay(stay, there, now);
  if (!blocked.length) return { moves: [own], problem: null };
  const theirs = stayWith(there, blocked[0].id);
  const without = (leases: readonly Held[], gone: readonly Held[]) =>
    leases.filter((lease) => !gone.includes(lease));
  const isSwap =
    isOpen(from) &&
    !inTheWay(stay, without(there, theirs), now).length &&
    !inTheWay(theirs, without(here, stay), now).length;
  return isSwap
    ? { moves: [own, { stay: theirs, from: to, to: from }], problem: null }
    : { moves: [own], problem: refusal(blocked, now) };
}

/** Every lease of both homes, with the home it has once this is done. */
const afterwards = (moves: readonly Move[]): Held[] =>
  [...moves[0].from.leases, ...moves[0].to.leases].map((lease) => {
    const move = moves.find(({ stay }) => stay.includes(lease));
    return move ? { ...lease, unitId: move.to.id } : lease;
  });

/** Which home the copies name that people signed, or are asked to sign, by lease. */
const homesSigned = async (client: Client, organizationId: string): Promise<Map<string, string>> =>
  new Map(
    (
      await client.$queryRaw<{ leaseId: string; unitId: string | null }[]>`
        SELECT "leaseId", "snapshot"->'unit'->>'id' AS "unitId" FROM "LeaseAgreement"
        WHERE "organizationId" = ${organizationId} AND "supersededAt" IS NULL`
    ).map(({ leaseId, unitId }) => [leaseId, unitId ?? '']),
  );

/** What is signed under a lease and names another home, as long as it counts in the new one. */
function signingOf(
  lease: Held,
  moves: readonly Move[],
  signed: ReadonlyMap<string, string>,
  now: Date,
): 'signed' | 'sent' | null {
  const { to } = moves.find(({ stay }) => stay.includes(lease))!;
  const leases = afterwards(moves).filter(({ unitId }) => unitId === to.id);
  const { id, status, eSignStatus } = lease;
  if (status !== 'ACTIVE' || isTakenOver({ ...lease, unit: { leases } }, now)) return null;
  // One that was marked signed without a record of it says nothing that could be told.
  if (eSignStatus === 'SIGNED') return signed.has(id) && signed.get(id) !== to.id ? 'signed' : null;
  return eSignStatus === 'SENT' || eSignStatus === 'PARTIALLY_SIGNED' ? 'sent' : null;
}

/** A home that a lease can go to, or why it can't. */
export type HomeChoice = {
  id: string;
  name: string;
  /** Its tenants, or that it has none. */
  who: string;
  problem: string | null;
  /** Those who come from there in exchange. */
  swap: { leaseId: string; people: string[] } | null;
  /** Everyone has signed for the old home, or was sent something to sign for it. */
  signed: boolean;
  sent: boolean;
  /** What it is offered for. */
  rentCents: Cents | null;
};
export type HomeChoices = {
  /** The home it has now. */
  from: string;
  buildings: { id: string; name: string; homes: HomeChoice[] }[];
  /**
   * What a lease asks for that is still being written, whether that is what its home is offered for, and
   * whether its deposit is a month's rent, which changes with it.
   */
  rent: { cents: Cents; isListed: boolean; withDeposit: boolean } | null;
};

function whoIsAt({ leases }: Home, now: Date): string {
  const lease = currentLease(
    leases.filter(({ status }) => status === 'ACTIVE'),
    now,
  );
  if (!lease) return 'Vacant';
  const people = listText(namesOn(lease)) || 'Somebody else';
  return hasStarted(lease, now)
    ? people
    : `${people} from ${comingDay(dateInput(lease.startDate), dateInput(now))}`;
}

/** The leases that a draft renews which was sent to be signed. */
const renewedAndSent = async (client: Client, organizationId: string): Promise<Set<string>> =>
  new Set(
    (
      await client.$queryRaw<{ id: string | null }[]>`
        SELECT d."data"->>'renewId' AS id FROM "LeaseDraft" d JOIN "Lease" l ON l."id" = d."leaseId"
        WHERE l."organizationId" = ${organizationId} AND l."status" = 'DRAFT'
          AND l."eSignStatus" IN ('SENT', 'PARTIALLY_SIGNED')`
    ).flatMap(({ id }) => id ?? []),
  );

/** Every other home, building by building, and what it takes to bring a lease there. */
export async function homesToChoose(
  organizationId: string,
  leaseId: string,
  { client = db, now = new Date() }: Pick<MoveOptions, 'client' | 'now'> = {},
): Promise<HomeChoices | null> {
  const lease = await client.lease.findFirst({
    where: { id: leaseId, organizationId },
    select: { unitId: true, status: true, eSignStatus: true, monthlyRent: true, deposit: true },
  });
  if (!lease) return null;
  const [units, signed, renewed] = await Promise.all([
    client.unit.findMany({
      where: {
        organizationId,
        OR: [{ id: lease.unitId }, { status: { not: 'ARCHIVED' }, property: { archivedAt: null } }],
      },
      select: withLeases,
    }),
    homesSigned(client, organizationId),
    renewedAndSent(client, organizationId),
  ]);
  const from = units.find(({ id }) => id === lease.unitId)!;
  const names = homeNames(units);
  const stay = stayWith(from.leases, leaseId);
  const isDraft = lease.status === 'DRAFT';
  if (!isDraft && !stay.length) return null;
  const wasSent = ['SENT', 'PARTIALLY_SIGNED'].includes(lease.eSignStatus);
  const listed = ({ listedRent }: Home) => listedRent && toCents(listedRent);

  const choice = (to: Home): HomeChoice => {
    const { moves, problem } = isDraft
      ? { moves: [], problem: null }
      : planMove(stay, from, to, now);
    const moving = moves.flatMap((move) => move.stay);
    const signing = moving.map((one) => signingOf(one, moves, signed, now));
    const theirs = moves[1]?.stay;
    return {
      id: to.id,
      name: names.get(to.id)!.name,
      who: whoIsAt(to, now),
      problem,
      swap: theirs
        ? { leaseId: theirs[0].id, people: namesOn(currentLease(theirs, now) ?? theirs[0]) }
        : null,
      signed: signing.includes('signed'),
      sent:
        signing.includes('sent') ||
        (isDraft && wasSent) ||
        moving.some(({ id }) => renewed.has(id)),
      rentCents: listed(to),
    };
  };
  const others = Map.groupBy(
    units.filter((unit) => unit !== from),
    ({ propertyId }) => propertyId,
  );
  const cents = toCents(lease.monthlyRent);
  return {
    from: names.get(from.id)!.name,
    buildings: [...others]
      .map(([id, homes]) => ({
        id,
        name: homes[0].property.name,
        homes: homes.map(choice).sort((a, b) => byNumber.compare(a.name, b.name)),
      }))
      .sort((a, b) => byNumber.compare(a.name, b.name)),
    rent: isDraft
      ? {
          cents,
          isListed: !cents || cents === listed(from),
          withDeposit: cents === toCents(lease.deposit),
        }
      : null,
  };
}

/** Saved, these would owe another amount today than they do now. Below zero, it is their credit. */
export class OwedElsewhere extends Error {
  constructor(readonly owed: { name: string; before: Cents; after: Cents }[]) {
    super('This changes what is owed today.');
    this.name = 'OwedElsewhere';
  }
}

export type MoveOptions = {
  client?: PrismaClient;
  now?: Date;
  actorName?: string | null;
  /** One of the leases that come from there in exchange, as whoever saves it was shown. */
  swap?: string | null;
  /** What becomes of the signatures. With `ask`, whoever saves it has to say so first. */
  signatures?: 'keep' | 'again' | 'ask';
  /** Somebody has seen what this does to the money that is owed. If not, `OwedElsewhere` tells them. */
  confirmed?: boolean;
  /** A lease that is still being written asks for what the other home is offered for. */
  listed?: boolean;
};

const movedText = ({ from, to }: Pick<Move, 'from' | 'to'>) =>
  `from ${homeName(from)} to ${homeName(to)}`;

/** The leases that were to renew a stay and never began: drafts, and those that were called off. */
const renewalsOf = async (tx: Tx, organizationId: string, { stay, from }: Move): Promise<Held[]> =>
  (
    await tx.lease.findMany({
      where: {
        ...{ organizationId, unitId: from.id, id: { notIn: stay.map(({ id }) => id) } },
        OR: stay.flatMap(({ id: equals }) => [
          { draft: { is: { data: { path: ['renewId'], equals } } } },
          { termsSnapshot: { path: ['renewsLeaseId'], equals } },
        ]),
      },
      select: withPeople,
    })
  ).filter((lease) => lease.status === 'DRAFT' || neverStarted(lease));

/** Puts the leases of a stay into another home. What they say about it follows, unless it was signed. */
async function moveStay(
  tx: Tx,
  organizationId: string,
  move: Move,
  fields: Partial<WizardDraft>,
  signedOnes: readonly Held[],
  { signatures, actorName }: Pick<MoveOptions, 'signatures' | 'actorName'>,
): Promise<void> {
  const { stay, to } = move;
  // The editor asks for what is missing in a draft. Nobody can fill it in once a lease runs.
  const known = Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== ''));
  for (const lease of [...stay, ...(await renewalsOf(tx, organizationId, move))]) {
    const { id, status, eSignStatus } = lease;
    const asks = signedOnes.includes(lease);
    // One that is over isn't signed again, nor is one that was marked signed without a record of it.
    const keeps =
      status === 'ACTIVE'
        ? eSignStatus === 'SIGNED' && (!asks || signatures === 'keep')
        : eSignStatus !== 'NOT_SENT';
    if (status === 'DRAFT') await moveDraft(tx, organizationId, id, to.id, fields);
    else {
      if (keeps) await keepSignatures(tx, true);
      await tx.lease.updateMany({ where: { id, organizationId }, data: { unitId: to.id } });
      if (keeps) await keepSignatures(tx, false);
      else await refreshLeaseTerms(tx, organizationId, id, known);
    }
    const signing = asks ? [keeps ? 'Signatures kept' : 'To be signed again'] : [];
    await recordLeaseEvents(tx, organizationId, id, [
      { kind: 'NOTE', actorName, message: [`Moved ${movedText(move)}`, ...signing].join(' · ') },
    ]);
  }
}

/** Everybody who lived there under one of the leases. */
const peopleOf = (stay: readonly Held[]): string[] => [
  ...new Set(
    stay.flatMap(({ tenants, formerTenants }) =>
      [...tenants, ...formerTenants].map(({ tenantId }) => tenantId),
    ),
  ),
];

const isOn = (stay: readonly Held[], tenantId: string) => peopleOf(stay).includes(tenantId);

/** What they reported while they lived there was about the other home, or about all of its building. */
async function repairsOf(tx: Tx, organizationId: string, { stay, from }: Move) {
  const [{ startDate }] = stay;
  const after = lived(from).find((one) => !stay.includes(one) && one.startDate > startDate);
  const repairs = await tx.maintenanceRequest.findMany({
    where: {
      ...{ organizationId, tenantId: { in: peopleOf(stay) } },
      createdAt: { gte: startDate, ...(after && { lt: after.startDate }) },
      OR: [{ unitId: from.id }, { unitId: null, propertyId: from.propertyId }],
    },
    select: { id: true, unitId: true },
  });
  const idsOf = (some: typeof repairs) => some.map(({ id }) => id);
  return {
    home: idsOf(repairs.filter(({ unitId }) => unitId)),
    building: idsOf(repairs.filter(({ unitId }) => !unitId)),
  };
}

async function moveRepairs(tx: Tx, organizationId: string, moves: readonly Move[]): Promise<void> {
  const repairs = new Map<Move, Awaited<ReturnType<typeof repairsOf>>>();
  for (const move of moves) repairs.set(move, await repairsOf(tx, organizationId, move));
  for (const [{ to }, { home, building }] of repairs) {
    const { id: unitId, propertyId } = to;
    // A house is no more than its one home.
    const isBuilding = to.property.type === 'MULTI_UNIT';
    for (const [ids, at] of [
      [home, { propertyId, unitId }],
      [building, { propertyId, unitId: isBuilding ? null : unitId }],
    ] as const) {
      if (!ids.length) continue;
      await tx.maintenanceRequest.updateMany({
        where: { organizationId, id: { in: ids } },
        data: at,
      });
      await movePhotos(tx, organizationId, ids, at);
    }
  }
}

/** Somebody's autopay is for their home, and there is one for each. */
async function moveAutopay(
  tx: Tx,
  organizationId: string,
  tenantId: string,
  moves: readonly Move[],
): Promise<void> {
  const homes = [moves[0].from.id, moves[0].to.id].toSorted();
  for (const id of homes) await lock(tx, `autopay:${tenantId}:${id}`);
  const rows = await tx.autopay.findMany({
    where: { organizationId, tenantId, unitId: { in: homes } },
  });
  // It stays where they still live, under another lease.
  const goesTo = (unitId: string) => {
    const move = moves.find(({ stay, from }) => from.id === unitId && isOn(stay, tenantId));
    const others = move?.from.leases.filter((lease) => !move.stay.includes(lease)) ?? [];
    return others.some((lease) => lease.status === 'ACTIVE' && isOn([lease], tenantId))
      ? undefined
      : move?.to.id;
  };
  const [own, ...others] = rows.toSorted(
    (a, b) => Number(!goesTo(a.unitId)) - Number(!goesTo(b.unitId)),
  );
  const target = own && goesTo(own.unitId);
  if (!target) return;
  const [other] = others;
  if (!other) {
    await tx.autopay.update({ where: { id: own.id }, data: { unitId: target } });
    return;
  }
  // They had one there before. Only one that is on takes the place of one that isn't.
  if (!goesTo(other.unitId) && (own.stoppedAt || !other.stoppedAt)) return;
  const agreed = ({ paymentMethodId, daysBefore, share, upTo, since, ...one }: typeof own) => ({
    ...{ paymentMethodId, daysBefore, share, upTo, since },
    ...{ agreedAt: one.agreedAt, stoppedAt: one.stoppedAt, stoppedByOffice: one.stoppedByOffice },
  });
  const runs = await tx.autopayRun.findMany({
    where: { autopayId: { in: [own.id, other.id] } },
    select: { id: true, autopayId: true, leaseId: true, dueDate: true },
  });
  for (const [before, after] of [
    [other.id, own.id],
    [own.id, other.id],
  ]) {
    // Where both have tried the same rent, each has done so after this as well.
    const tried = runs.filter(({ autopayId }) => autopayId === after);
    const ids = runs
      .filter(({ autopayId }) => autopayId === before)
      .filter(({ leaseId, dueDate }) =>
        tried.every(
          (run) => run.leaseId !== leaseId || run.dueDate.getTime() !== dueDate.getTime(),
        ),
      )
      .map(({ id }) => id);
    await tx.autopayRun.updateMany({ where: { id: { in: ids } }, data: { autopayId: after } });
  }
  await tx.autopay.update({ where: { id: own.id }, data: agreed(other) });
  await tx.autopay.update({ where: { id: other.id }, data: agreed(own) });
}

/** A home is let as long as a lease runs there. */
async function settleHomes(
  tx: Tx,
  organizationId: string,
  { from, to }: Move,
  leases: readonly Held[],
): Promise<void> {
  for (const home of [from, to]) {
    const isLet = (all: readonly Held[]) =>
      all.some(({ unitId, status }) => unitId === home.id && status === 'ACTIVE');
    if (isLet(home.leases) !== isLet(leases))
      await tx.unit.updateMany({
        where: { id: home.id, organizationId },
        data: { status: isLet(leases) ? 'OCCUPIED' : 'VACANT' },
      });
  }
}

/** The letter about a deposit names the home. */
async function assertNoStatement(
  tx: Tx,
  organizationId: string,
  moves: readonly Move[],
): Promise<void> {
  const leases = moves.flatMap(({ stay }) => stay);
  const sent = await tx.depositReturn.findFirst({
    where: { organizationId, leaseId: { in: leases.map(({ id }) => id) }, sentAt: { not: null } },
    select: { leaseId: true },
  });
  if (!sent) return;
  const [name] = namesOn(leases.find(({ id }) => id === sent.leaseId)!);
  throw new LeaseServiceError(`${name}’s deposit statement was sent. Reopen it first.`);
}

/** Brings a lease, or one that is still being written, to another home. */
export async function changeHome(
  organizationId: string,
  leaseId: string,
  unitId: string,
  {
    client = db,
    now = new Date(),
    actorName,
    swap = null,
    signatures = 'again',
    confirmed = true,
    listed = false,
  }: MoveOptions = {},
): Promise<void> {
  await client.$transaction(async (tx) => {
    const where = { id: leaseId, organizationId };
    const found = await tx.lease.findFirst({ where, select: { unitId: true } });
    if (!found || found.unitId === unitId) throw changed();
    // Always in the same order, so that no two moves wait for each other. The old home can be archived.
    const ids = [found.unitId, unitId];
    await tx.$queryRaw`
      SELECT 1 FROM "Unit" WHERE "organizationId" = ${organizationId} AND "id" IN (${Prisma.join(ids)})
      ORDER BY "id" FOR UPDATE`;
    await lockLedger(tx, organizationId, leaseId);
    const homes = await tx.unit.findMany({
      where: { organizationId, id: { in: ids } },
      select: withLeases,
    });
    const [from, to] = ids.map((id) => homes.find((home) => home.id === id));
    const lease = await tx.lease.findFirst({
      where: { ...where, unitId: found.unitId },
      select: { status: true, termsSnapshot: true, draft: { select: { data: true } } },
    });
    if (!from || !lease) throw changed();
    if (!to) throw new LeaseServiceError('Choose a home.', 'home');
    if (!isOpen(to))
      throw new LeaseServiceError('This home is archived. Restore it first.', 'home');

    if (lease.status === 'DRAFT') {
      if (renewedLeaseId(lease))
        throw new LeaseServiceError('This renews a lease. Change the home of that one.');
      const fields = await forHome(tx, organizationId, unitId, from.property.ownerId);
      const rent = listed ? to.listedRent : null;
      await moveDraft(tx, organizationId, leaseId, unitId, fields, rent);
      await recordLeaseEvents(tx, organizationId, leaseId, [
        { kind: 'NOTE', actorName, message: `Moved ${movedText({ from, to })}` },
      ]);
      return;
    }

    const stay = stayWith(from.leases, leaseId);
    if (!stay.length) throw changed();
    const { moves, problem } = planMove(stay, from, to, now);
    if (problem) throw new LeaseServiceError(problem, 'home');
    const theirs = moves[1]?.stay;
    if (theirs ? !theirs.some(({ id }) => id === swap) : swap) throw changed();
    await assertNoStatement(tx, organizationId, moves);
    const signed = await homesSigned(tx, organizationId);
    const signedOnes = moves
      .flatMap((move) => move.stay)
      .filter((one) => signingOf(one, moves, signed, now) === 'signed');
    if (signedOnes.length && signatures === 'ask')
      throw new LeaseServiceError('Choose one.', 'signatures');

    // Whoever had the home before goes on where this lease had taken over, and the other way round.
    const leases = afterwards(moves);
    const [was, is] = [[...from.leases, ...to.leases], leases].map(rentSchedules);
    const rents = leases.flatMap(({ id, status, ...one }) => {
      const [before, after] = [was.get(id)!, is.get(id)!];
      if (status !== 'ACTIVE' || isDeepStrictEqual(before, after)) return [];
      return [{ id, before, after, name: namesOn(one)[0] ?? 'the tenants' }];
    });
    for (const { before } of rents) await postRent(tx, organizationId, before, now);
    const owes = async () => {
      const owed: Cents[] = [];
      for (const { id } of rents) owed.push(await owedToday(tx, organizationId, id, now));
      return owed;
    };
    const owedBefore = await owes();

    // What each home says about its landlord is read from the leases that were written for it so far.
    const fields = new Map<Move, Partial<WizardDraft>>();
    for (const move of moves) {
      const { from, to } = move;
      fields.set(move, await forHome(tx, organizationId, to.id, from.property.ownerId));
    }
    // The database never sees two of them in one home at once.
    const others = (theirs ?? []).filter(({ status }) => status === 'ACTIVE').map(({ id }) => id);
    const setOthers = (status: 'ACTIVE' | 'ENDED') =>
      tx.lease.updateMany({ where: { organizationId, id: { in: others } }, data: { status } });
    await setOthers('ENDED');
    for (const [move, about] of fields)
      await moveStay(tx, organizationId, move, about, signedOnes, { signatures, actorName });
    await setOthers('ACTIVE');
    await moveRepairs(tx, organizationId, moves);
    for (const tenantId of peopleOf(moves.flatMap((move) => move.stay)))
      await moveAutopay(tx, organizationId, tenantId, moves);
    await settleHomes(tx, organizationId, moves[0], leases);

    for (const { id, before, after, name } of rents) {
      const paid = await fitRent(tx, organizationId, after, { now });
      const stuck = paid.findLast(({ dueDate }) => rentFrom(before, dueDate));
      if (stuck) throw paidRent(stuck, `${name}’s lease`, undefined, 'home');
      await addRentSince(tx, organizationId, after, { was: before, now });
      await postRent(tx, organizationId, after, now);
      if (moves.some((move) => move.stay.some((one) => one.id === id))) continue;
      const [whose = 'Another'] = namesOn(stay.at(-1)!);
      await recordLeaseEvents(tx, organizationId, id, [
        { kind: 'NOTE', actorName, message: `${whose}’s lease moved ${movedText(moves[0])}` },
      ]);
    }
    const owedAfter = await owes();
    const owed = rents.flatMap(({ name }, index) => {
      const [before, after] = [owedBefore[index], owedAfter[index]];
      return before === after ? [] : [{ name, before, after }];
    });
    if (owed.length && !confirmed) throw new OwedElsewhere(owed);
  }, ONE_AT_A_TIME);
}
