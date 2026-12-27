import { Prisma, type PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { beginReturns, isOnStatement } from '@/lib/deposits/store';
import {
  addMonths,
  chargeData,
  isLeaseRent,
  missingRent,
  monthKey,
  monthStart,
  rentMonthOn,
  type RentSchedule,
} from '@/lib/ledger/core';
import {
  ensureRentCharges,
  homeLeases,
  leaseTerms,
  lockLedger,
  rentSchedule,
  shareTenants,
  toLedgerCharge,
} from '@/lib/ledger/store';
import { formatDate } from '@/lib/properties/format';
import { keepsDates, leavingProblem, utcDay, type BeforeEnd, type LeavingDates } from './close';
import { dateInput } from './core';
import { goesOn, hasStarted, lastDay, neverStarted, nextStart, runsThrough } from './current';
import { recordLeaseEvents } from './events';
import { fitRent } from './rent';
import { LeaseServiceError, overlapError, takeOver } from './service';

/**
 * A lease that was ended by mistake, or on the wrong day. Either can be put right until the deposit
 * statement is sent, which says how everything stood.
 */

type Client = PrismaClient | Prisma.TransactionClient;
type Tx = Prisma.TransactionClient;
type Options = { client?: PrismaClient; now?: Date };

const isOver = { status: { in: ['ENDED', 'TERMINATED'] } } satisfies Prisma.LeaseWhereInput;
const withHome = {
  unit: { select: { status: true, leases: homeLeases } },
} satisfies Prisma.LeaseInclude;
type Ended = Omit<Prisma.LeaseGetPayload<{ include: typeof withHome }>, 'termsSnapshot'>;
type Other = Ended['unit']['leases'][number];

/** A lease that is over, held until the transaction is done: the home first and the ledger after it. */
async function holdEnded(tx: Tx, organizationId: string, leaseId: string): Promise<Ended> {
  const where = { id: leaseId, organizationId };
  const found = await tx.lease.findFirst({ where, select: { unitId: true } });
  if (!found) throw new LeaseServiceError('Lease not found.');
  await tx.$executeRaw`SELECT 1 FROM "Unit" WHERE "id" = ${found.unitId} AND "organizationId" = ${organizationId} FOR UPDATE`;
  await lockLedger(tx, organizationId, leaseId);
  const lease = await tx.lease.findFirst({ where: { ...where, ...isOver }, include: withHome });
  if (!lease) throw new LeaseServiceError('This has changed. Reload the page.');
  if (await isOnStatement(tx, organizationId, leaseId, new Date(0)))
    throw new LeaseServiceError('The deposit statement was sent. Reopen it first.');
  return lease;
}

const dateOf = (day: string | null) => (day === null ? null : new Date(day));

/** What a lease was before it ended. Of older ones the app doesn't know it, so it goes by their dates. */
function beforeIt(lease: Ended): Pick<BeforeEnd, 'status' | 'others'> & {
  endDate: Date;
  moveOutDate: Date | null;
} {
  const kept = lease.beforeEnd as BeforeEnd | null;
  if (kept)
    return { ...kept, endDate: new Date(kept.endDate), moveOutDate: dateOf(kept.moveOutDate) };
  const status = neverStarted(lease) && !keepsDates(lease) ? 'DRAFT' : 'ACTIVE';
  return { status, others: [], endDate: lease.endDate, moveOutDate: null };
}

/** It was over when it was entered, and charges no rent for any day of it. */
const enteredOver = (lease: Ended) =>
  !lease.beforeEnd && lease.chargedFrom !== null && lease.chargedFrom > lastDay(lease);

/** The other leases that somebody lived under in the same home, or is about to, in order. */
const othersAt = ({ id, unit: { leases } }: Ended): Other[] =>
  leases
    .filter((other) => other.id !== id && other.status !== 'DRAFT' && !neverStarted(other))
    .sort((a, b) => a.startDate.getTime() - b.startDate.getTime());

/** Whether both are for the same people. */
const isTheirs = ({ id, unit: { leases } }: Ended, other: Other) =>
  shareTenants(
    leases.find((lease) => lease.id === id)!,
    other,
  );

/** The lease that keeps this one from going on until its end date, or from going on at all. */
const inTheWay = (lease: Ended, endDate: Date, now: Date): Other | undefined =>
  othersAt(lease).find((other) => {
    const { startDate, status } = other;
    if (startDate < lease.startDate)
      return status === 'ACTIVE'
        ? other.endDate >= lease.startDate
        : lastDay(other) > lease.startDate;
    // Their own next lease takes over from it the way a renewal does.
    const renews = status === 'ACTIVE' && isTheirs(lease, other);
    return startDate <= endDate || (hasStarted(other, now) && !renews);
  });

async function refusal(tx: Tx, lease: Ended, other: Other): Promise<string> {
  const start = formatDate(other.startDate);
  if (other.status !== 'ACTIVE' && other.startDate > lease.startDate && isTheirs(lease, other))
    return `They went on with the lease from ${start}. Reopen that one.`;
  const name = await nameOn(tx, lease.organizationId, other.id);
  return other.status === 'ACTIVE'
    ? `${name} has a lease here from ${start}.`
    : `${name} lived here from ${start} to ${formatDate(lastDay(other))}.`;
}

async function nameOn(tx: Tx, organizationId: string, leaseId: string): Promise<string> {
  const first = await tx.leaseTenant.findFirst({
    where: { organizationId, leaseId },
    orderBy: [{ isPrimary: 'desc' }, { tenantId: 'asc' }],
    select: { tenant: { select: { name: true } } },
  });
  return first?.tenant.name ?? 'Somebody else';
}

/** Takes the end of a lease back: it goes on the way it was, and its rent with it. */
export async function reopenEnded(
  organizationId: string,
  leaseId: string,
  actorName: string,
  { client = db, now = new Date() }: Options = {},
): Promise<void> {
  await client
    .$transaction(async (tx) => {
      const lease = await holdEnded(tx, organizationId, leaseId);
      const { status, endDate, moveOutDate, others } = beforeIt(lease);
      if (lease.unit.status === 'ARCHIVED')
        throw new LeaseServiceError('This home is archived. Restore it first.');
      const isActive = status === 'ACTIVE';
      const other = isActive && inTheWay(lease, endDate, now);
      if (other) throw new LeaseServiceError(await refusal(tx, lease, other));
      await tx.lease.updateMany({
        where: { id: leaseId, organizationId },
        data: { status, endDate, moveOutDate, beforeEnd: Prisma.DbNull },
      });
      for (const one of others)
        await tx.lease.updateMany({
          where: { id: one.id, organizationId, unitId: lease.unitId, status: 'ENDED' },
          data: { status: 'ACTIVE', moveOutDate: dateOf(one.moveOutDate) },
        });
      if (isActive) {
        await tx.unit.updateMany({
          where: { id: lease.unitId, organizationId },
          data: { status: 'OCCUPIED' },
        });
        // The lease before it went on where this one was to take over.
        if (neverStarted(lease)) await takeOver(tx, organizationId, lease, { again: true, now });
        const schedule = rentSchedule({ ...lease, status, endDate, moveOutDate });
        await fitRent(tx, organizationId, schedule, { now });
        await addRent(tx, organizationId, schedule, { after: endedOn(lease), until: now, now });
      }
      await recordLeaseEvents(tx, organizationId, leaseId, [
        { kind: 'NOTE', actorName, message: isActive ? 'Lease reopened' : 'Draft reopened' },
      ]);
    })
    .catch(overlapError);
  await ensureRentCharges(organizationId, now, client);
}

const endedOn = (lease: Ended) => lease.moveOutDate ?? lastDay(lease);

/** The rent that nobody was charged for after a day, because the lease counted as over by then. */
async function addRent(
  tx: Tx,
  organizationId: string,
  lease: RentSchedule,
  { after, until, now }: { after: Date; until: Date; now: Date },
): Promise<void> {
  const charges = (
    await tx.charge.findMany({ where: { organizationId, leaseId: lease.id, kind: 'RENT' } })
  ).map(toLedgerCharge);
  if (!charges.some(isLeaseRent)) return;
  const first = monthKey(rentMonthOn(lease, after).from);
  const missing = missingRent({ ...lease, status: 'ACTIVE' }, charges, first, monthKey(until));
  const data = missing
    .filter(({ dueDate }) => dueDate <= until)
    .map((rent) => ({ ...chargeData(organizationId, rent), createdAt: now }));
  if (data.length) await tx.charge.createMany({ data });
}

/** Whether they moved from this lease right into their next one. Then there is no day they left. */
const wasRenewed = (lease: Ended) =>
  !lease.moveOutDate &&
  othersAt(lease).some((other) => other.startDate > lease.startDate && isTheirs(lease, other));

/** Puts the day right on which a lease ended, with everything that follows from it. */
export async function changeLastDay(
  organizationId: string,
  leaseId: string,
  day: Date,
  actorName: string,
  { client = db, now = new Date() }: Options = {},
): Promise<void> {
  await client.$transaction(async (tx) => {
    const lease = await holdEnded(tx, organizationId, leaseId);
    if (neverStarted(lease) || wasRenewed(lease))
      throw new LeaseServiceError('This has changed. Reload the page.');
    const next = othersAt(lease).find(({ startDate }) => startDate > lease.startDate);
    const problem =
      leavingProblem(lease, day, now) ??
      (next && day > next.startDate
        ? `The next lease here started ${formatDate(next.startDate)}.`
        : null);
    if (problem) throw new LeaseServiceError(problem, 'left');
    const was = endedOn(lease);
    if (day.getTime() === was.getTime()) return;
    // Nobody knows any more what an older one said, and it can have been shortened to the day they left.
    const known = lease.beforeEnd || keepsDates(lease) || goesOn(lease);
    const endDate = known || day < lease.endDate ? beforeIt(lease).endDate : day;
    const schedule = { ...leaseTerms({ ...lease, endDate, moveOutDate: day }), nextStart: null };
    await fitRent(tx, organizationId, schedule, { now });
    if (day > was) await addRent(tx, organizationId, schedule, { after: was, until: day, now });
    await tx.lease.updateMany({
      where: { id: leaseId, organizationId },
      data: {
        moveOutDate: day,
        endDate: keepsDates(lease) || day >= endDate ? endDate : day,
        ...(enteredOver(lease) && {
          chargedFrom: monthStart(addMonths(monthKey(day), 1)),
          term: day > endDate ? 'FIXED_THEN_MONTHLY' : lease.term,
        }),
      },
    });
    await beginReturns(tx, organizationId, lease.unitId, leaseId, now);
    await recordLeaseEvents(tx, organizationId, leaseId, [
      {
        kind: 'NOTE',
        actorName,
        message: `Last day moved from ${formatDate(was)} to ${formatDate(day)}`,
      },
    ]);
  });
}

/** What can still be put right about a lease that is over. */
export type LeaseEnding = {
  /** The day it ended, and those it can have ended on. Null where nobody left. */
  days: LeavingDates | null;
  /** Null where somebody has lived there since. */
  reopen: {
    /** It was one that hadn't begun, and nobody had signed. */
    draft: boolean;
    /** Rent is charged for the days since. */
    rent: boolean;
    /** Whose autopay the app has stopped. Only they can turn it on again. */
    autopay: string[];
  } | null;
};

/** `money` is whether whoever asks may know how somebody pays. */
export async function loadEnding(
  organizationId: string,
  leaseId: string,
  { client = db, now = new Date(), money }: Options & { money: boolean },
): Promise<LeaseEnding | null> {
  const lease = await client.lease.findFirst({
    where: { id: leaseId, organizationId, ...isOver },
    omit: { termsSnapshot: true },
    include: withHome,
  });
  if (!lease) return null;
  const { status, endDate, moveOutDate } = beforeIt(lease);
  const isActive = status === 'ACTIVE';
  const other = isActive ? inTheWay(lease, endDate, now) : undefined;
  const before = { ...lease, status, endDate, moveOutDate };
  const until = runsThrough(before, nextStart(before));
  const next = othersAt(lease).find(({ startDate }) => startDate > lease.startDate);
  const today = utcDay(now);
  return {
    days:
      neverStarted(lease) || wasRenewed(lease)
        ? null
        : {
            value: dateInput(endedOn(lease)),
            min: dateInput(lease.startDate),
            max: dateInput(next && next.startDate < today ? next.startDate : today),
          },
    reopen:
      enteredOver(lease) || (other && hasStarted(other, now))
        ? null
        : {
            draft: !isActive,
            rent: isActive && !neverStarted(lease) && (!until || until > endedOn(lease)),
            autopay: isActive && money ? await stoppedAutopay(client, lease) : [],
          },
  };
}

async function stoppedAutopay(client: Client, lease: Ended): Promise<string[]> {
  const { organizationId, unitId, unit, id } = lease;
  const kept = lease.beforeEnd as BeforeEnd | null;
  const { tenants } = unit.leases.find((one) => one.id === id)!;
  const stopped = await client.autopay.findMany({
    where: {
      ...{ organizationId, unitId, tenantId: { in: tenants.map(({ tenantId }) => tenantId) } },
      stoppedAt: { gte: kept ? new Date(kept.at) : endedOn(lease) },
    },
    orderBy: [{ tenant: { name: 'asc' } }, { id: 'asc' }],
    select: { tenant: { select: { name: true } } },
  });
  return stopped.map(({ tenant }) => tenant.name);
}
