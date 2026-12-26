import type { Prisma, PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { homeName } from '@/lib/homes/plan';
import { hasStarted, lastDay } from '@/lib/leases/current';
import {
  isOver,
  lastOf,
  loadStay,
  stayLease,
  staysIn,
  stayWith,
  type StayLease,
} from '@/lib/leases/tenancy';
import type { At, ConditionLine, Entry, Progress, Report, Side } from './core';
import { isSettled, mayOpen, startReport, type Person } from './store';

const DAY_MS = 86_400_000;
const iso = (date: Date) => date.toISOString().slice(0, 10);

/** The day they moved in, or the one they left or plan to; null while nobody knows. */
export function dayOf(stay: readonly StayLease[], at: At, now: Date): Date | null {
  if (at === 'MOVE_IN') return stay[0]?.startDate ?? null;
  const last = lastOf(stay, now);
  if (!last) return null;
  return isOver(stay) ? lastDay(last) : (last.moveOutDate ?? null);
}

/** Around that day a report is there without being asked for. */
export function isTime(stay: readonly StayLease[], at: At, now: Date): boolean {
  const day = dayOf(stay, at, now)?.getTime();
  if (day === undefined) return false;
  const [before, after] = at === 'MOVE_IN' ? [14, 30] : [14, 60];
  return now.getTime() >= day - before * DAY_MS && now.getTime() < day + (after + 1) * DAY_MS;
}

export type ConditionView = {
  /** The lease whose page this is. */
  leaseId: string;
  at: At;
  side: Side;
  home: string;
  /** Who lives there, or did: those on the lease the report belongs to. */
  tenants: string[];
  day: string | null;
  report: Report | null;
  /** Somebody can begin one that isn't there yet. */
  open: boolean;
  /** There is a page for the end of their stay as well. */
  moveOut: boolean;
};

const entries = {
  orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  include: { photo: { select: { id: true } } },
} as const satisfies Prisma.ConditionRoom$entriesArgs;
type EntryRow = Prisma.ConditionEntryGetPayload<{ include: (typeof entries)['include'] }>;

/** A condition report as one of its sides sees it. Null when it is none of theirs. */
export async function loadCondition(
  person: Person,
  leaseId: string,
  at: At,
  { client = db, now = new Date() }: { client?: PrismaClient; now?: Date } = {},
): Promise<ConditionView | null> {
  const { organizationId, side, id } = person;
  const stay = await loadStay(client, organizationId, leaseId);
  if (!mayOpen(person, stay, at, now)) return null;
  const own = at === 'MOVE_IN' ? stay[0] : lastOf(stay, now)!;
  const find = () =>
    client.conditionReport.findFirst({
      where: { organizationId, at, leaseId: { in: stay.map((lease) => lease.id) } },
      orderBy: { createdAt: 'asc' },
      include: {
        rooms: {
          orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
          include: { entries, before: { include: { entries } } },
        },
      },
    });
  const [lease, settled, found] = await Promise.all([
    client.lease.findUniqueOrThrow({
      where: { id: own.id },
      select: {
        tenants: { select: { tenant: { select: { name: true } } }, orderBy: { tenantId: 'asc' } },
        unit: {
          select: { number: true, isImplicit: true, property: { select: { name: true } } },
        },
      },
    }),
    isSettled(client, organizationId, stay),
    find(),
  ]);
  const began = at === 'MOVE_IN' || hasStarted(own, now);
  const day = dayOf(stay, at, now);
  let report = found;
  if (!report && !settled && began && isTime(stay, at, now)) {
    await startReport(person, leaseId, at, { client, now });
    report = await find();
  }
  const shown = (entry: EntryRow): Entry => ({
    id: entry.id,
    by: entry.by,
    side: entry.side,
    on: entry.createdAt.toISOString(),
    mine: entry.side === side && (side === 'LANDLORD' || entry.byId === id),
    text: entry.text,
    photo: entry.photo?.id ?? null,
  });
  return {
    leaseId,
    at,
    side,
    home: homeName(lease.unit),
    tenants: lease.tenants.map(({ tenant }) => tenant.name),
    day: day && iso(day),
    report: report && {
      id: report.id,
      version: report.version,
      rooms: report.rooms.map((room) => ({
        id: room.id,
        name: room.name,
        entries: room.entries.map(shown),
        before: room.before?.entries.map(shown) ?? [],
      })),
      confirmed: {
        LANDLORD: report.landlordOn && {
          on: report.landlordOn.toISOString(),
          by: report.landlordBy ?? '',
        },
        TENANT: report.tenantOn && { on: report.tenantOn.toISOString(), by: report.tenantBy ?? '' },
      },
      closed: settled || Boolean(report.landlordOn && report.tenantOn),
    },
    open: !settled && began,
    moveOut: mayOpen(person, stay, 'MOVE_OUT', now) && hasStarted(stay[0], now),
  };
}

type NamedStay = readonly (Omit<StayLease, 'tenants'> & {
  tenants: { tenantId: string; tenant: { name: string } }[];
})[];
const named = {
  ...stayLease,
  tenants: {
    select: { tenantId: true, tenant: { select: { name: true } } },
    orderBy: [{ isPrimary: 'desc' }, { tenant: { name: 'asc' } }],
  },
} as const satisfies Prisma.LeaseSelect;

/** What is known about a stay: its reports, and whether its deposit is settled. */
type Known = { reports: Progress[]; settled: boolean };

async function known(
  organizationId: string,
  stays: readonly NamedStay[],
  client: PrismaClient,
): Promise<Map<NamedStay, Known>> {
  const all = new Map(
    stays.map((stay): [NamedStay, Known] => [stay, { reports: [], settled: false }]),
  );
  if (!stays.length) return all;
  const of = new Map(stays.flatMap((stay) => stay.map(({ id }) => [id, all.get(stay)!] as const)));
  const leaseId = { in: [...of.keys()] };
  const [reports, sent] = await Promise.all([
    client.conditionReport.findMany({
      where: { organizationId, leaseId },
      orderBy: { createdAt: 'asc' },
      select: {
        leaseId: true,
        at: true,
        landlordOn: true,
        tenantOn: true,
        rooms: { select: { entries: { select: { text: true } } } },
      },
    }),
    client.depositReturn.findMany({
      where: { organizationId, leaseId, sentAt: { not: null } },
      select: { leaseId: true },
    }),
  ]);
  for (const one of sent) of.get(one.leaseId)!.settled = true;
  for (const { leaseId, at, landlordOn, tenantOn, rooms } of reports) {
    const stay = of.get(leaseId)!;
    const entries = rooms.flatMap((room) => room.entries);
    const notes = entries.filter(({ text }) => text !== null).length;
    // One that was only looked at is nothing to come back to.
    if (entries.length && !stay.reports.some((other) => other.at === at))
      stay.reports.push({
        at,
        photos: entries.length - notes,
        notes,
        confirmed: { LANDLORD: landlordOn && iso(landlordOn), TENANT: tenantOn && iso(tenantOn) },
        closed: stay.settled || Boolean(landlordOn && tenantOn),
      });
  }
  return all;
}

/** A line for a report that has something in it, and around its day for one that doesn't yet. */
function lineOf(
  stay: NamedStay,
  at: At,
  { reports, settled }: Known,
  now: Date,
  always = false,
): ConditionLine[] {
  const last = lastOf(stay, now);
  if (!last) return [];
  const progress = reports.find((report) => report.at === at) ?? null;
  const due = !settled && isTime(stay, at, now);
  if (!progress && !due && !always) return [];
  const { tenants } = at === 'MOVE_IN' ? stay[0] : last;
  return [{ at, leaseId: last.id, who: tenants.map(({ tenant }) => tenant.name), due, progress }];
}

/** The reports of each home: of those who live there or come next, and of whoever has just left. */
export async function conditionsIn(
  organizationId: string,
  unitIds: string[],
  { client = db, now = new Date() }: { client?: PrismaClient; now?: Date } = {},
): Promise<Map<string, ConditionLine[]>> {
  const leases = await client.lease.findMany({
    where: { organizationId, unitId: { in: unitIds }, status: { not: 'DRAFT' } },
    select: named,
  });
  const homes = Map.groupBy(leases, ({ unitId }) => unitId);
  const staysOf = new Map(
    [...homes].map(([unitId, all]) => [
      unitId,
      staysIn(all).filter((stay) => !isOver(stay) || isTime(stay, 'MOVE_OUT', now)),
    ]),
  );
  const found = await known(organizationId, [...staysOf.values()].flat(), client);
  return new Map(
    [...staysOf].map(([unitId, stays]) => [
      unitId,
      stays.flatMap((stay) => [
        ...(isOver(stay) ? [] : lineOf(stay, 'MOVE_IN', found.get(stay)!, now)),
        ...lineOf(stay, 'MOVE_OUT', found.get(stay)!, now),
      ]),
    ]),
  );
}

/** The reports of one stay, for one of its sides. The landlord's page of a lease always has both. */
export async function conditionOf(
  person: Pick<Person, 'organizationId' | 'side' | 'id'>,
  leaseId: string,
  { client = db, now = new Date() }: { client?: PrismaClient; now?: Date } = {},
): Promise<ConditionLine[]> {
  const { organizationId, side } = person;
  const leases = await client.lease.findMany({
    where: { organizationId, unit: { leases: { some: { id: leaseId, organizationId } } } },
    select: named,
  });
  const stay = stayWith(leases, leaseId);
  const found = (await known(organizationId, [stay], client)).get(stay)!;
  const began = stay.length > 0 && hasStarted(stay[0], now);
  return (['MOVE_IN', 'MOVE_OUT'] as const)
    .filter((at) => mayOpen(person, stay, at, now))
    .flatMap((at) =>
      lineOf(stay, at, found, now, side === 'LANDLORD' && (at === 'MOVE_IN' || began)),
    )
    .map((line) => ({ ...line, leaseId }));
}
