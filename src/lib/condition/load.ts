import type { Prisma, PrismaClient } from '@prisma/client';
import type { Person, Side } from '@/lib/auth/person';
import { db } from '@/lib/db/client';
import { homeName } from '@/lib/homes/plan';
import { hasStarted, onLease } from '@/lib/leases/current';
import {
  isOver,
  lastOf,
  loadStay,
  stayLease,
  staysIn,
  stayWith,
  type StayLease,
} from '@/lib/leases/tenancy';
import { dayIn } from '@/lib/reader-day';
import type { At, ConditionLine, Entry, Progress, Report } from './core';
import { isTime, leaseDay } from './days';
import { isConfirmed, isSettled, leaseOf, mayOpen, startReport } from './store';

const iso = (date: Date) => date.toISOString().slice(0, 10);

type Options = { client?: PrismaClient; now?: Date };

export type ConditionView = {
  /** The lease whose page this is. */
  leaseId: string;
  at: At;
  side: Side;
  home: string;
  /** Who lives there, or did: those on the lease the report belongs to. */
  tenants: string[];
  /** The day they moved in or out: the one typed for this report, else the lease's. */
  day: string | null;
  /** The lease's. */
  usual: string | null;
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
  { client = db, now = new Date() }: Options = {},
): Promise<ConditionView | null> {
  const { organizationId, side, id } = person;
  const stay = await loadStay(client, organizationId, leaseId);
  if (!mayOpen(person, stay, at, now)) return null;
  const own = leaseOf(stay, at, now);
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
  const usual = leaseDay(stay, at, now);
  let report = found;
  if (!report && !settled && began && isTime(usual, at, now)) {
    await startReport(person, leaseId, at, { client, now });
    report = await find();
  }
  const shown = (entry: EntryRow): Entry => ({
    id: entry.id,
    by: entry.by,
    side: entry.side,
    on: entry.createdAt.toISOString(),
    edited: entry.editedAt && entry.editedAt.toISOString(),
    mine: entry.side === side && (side === 'LANDLORD' || entry.byId === id),
    text: entry.text,
    photo: entry.photo?.id ?? null,
  });
  const day = report?.day ?? usual;
  return {
    leaseId,
    at,
    side,
    home: homeName(lease.unit),
    tenants: lease.tenants.map(({ tenant }) => tenant.name),
    day: day && iso(day),
    usual: usual && iso(usual),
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
        TENANT: report.tenantOn && {
          on: report.tenantOn.toISOString(),
          by: report.tenantBy ?? '',
          ...(report.paperOn && {
            paper: { by: report.paperBy ?? '', on: report.paperOn.toISOString() },
          }),
        },
      },
      closed: settled || isConfirmed(report, side),
      settled,
    },
    open: !settled && began,
    moveOut: mayOpen(person, stay, 'MOVE_OUT', now) && hasStarted(stay[0], now),
  };
}

type NamedStay = readonly (Omit<StayLease, 'tenants'> & {
  tenants: (StayLease['tenants'][number] & { tenant: { name: string } })[];
})[];
const named = {
  ...stayLease,
  tenants: {
    select: { ...onLease.select, tenant: { select: { name: true } } },
    orderBy: [{ isPrimary: 'desc' }, { tenant: { name: 'asc' } }],
  },
} as const satisfies Prisma.LeaseSelect;

/** What is known about a stay: its reports, the days typed for them, and whether its deposit is settled. */
type Known = { reports: Progress[]; days: Partial<Record<At, Date>>; settled: boolean };

async function known(
  organizationId: string,
  stays: readonly NamedStay[],
  client: PrismaClient,
  /** Of whoever reads when both sides confirmed them. */
  zone: string | undefined,
): Promise<Map<NamedStay, Known>> {
  const all = new Map(
    stays.map((stay): [NamedStay, Known] => [stay, { reports: [], days: {}, settled: false }]),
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
        day: true,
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
  for (const { leaseId, at, day, landlordOn, tenantOn, rooms } of reports) {
    const stay = of.get(leaseId)!;
    if (day) stay.days[at] ??= day;
    const entries = rooms.flatMap((room) => room.entries);
    const notes = entries.filter(({ text }) => text !== null).length;
    // One that was only looked at is nothing to come back to.
    if (entries.length && !stay.reports.some((other) => other.at === at))
      stay.reports.push({
        at,
        photos: entries.length - notes,
        notes,
        confirmed: {
          LANDLORD: landlordOn && dayIn(zone, landlordOn),
          TENANT: tenantOn && dayIn(zone, tenantOn),
        },
        closed: stay.settled || Boolean(landlordOn && tenantOn),
      });
  }
  return all;
}

/** A line for a report that has something in it, and around its day for one that doesn't yet. */
function lineOf(
  stay: NamedStay,
  at: At,
  { reports, days, settled }: Known,
  now: Date,
  always = false,
): ConditionLine[] {
  const last = lastOf(stay, now);
  if (!last) return [];
  const progress = reports.find((report) => report.at === at) ?? null;
  const due = !settled && isTime(days[at] ?? leaseDay(stay, at, now), at, now);
  if (!progress && !due && !always) return [];
  const { tenants } = at === 'MOVE_IN' ? stay[0] : last;
  return [{ at, leaseId: last.id, who: tenants.map(({ tenant }) => tenant.name), due, progress }];
}

/** The reports of each home: of those who live there or come next, and of whoever has just left. */
export async function conditionsIn(
  organizationId: string,
  unitIds: string[],
  { client = db, now = new Date(), zone }: Options & { zone?: string } = {},
): Promise<Map<string, ConditionLine[]>> {
  const leases = await client.lease.findMany({
    where: { organizationId, unitId: { in: unitIds }, status: { not: 'DRAFT' } },
    select: named,
  });
  const homes = Map.groupBy(leases, ({ unitId }) => unitId);
  const staysOf = new Map(
    [...homes].map(([unitId, all]) => [
      unitId,
      staysIn(all).filter(
        (stay) => !isOver(stay) || isTime(leaseDay(stay, 'MOVE_OUT', now), 'MOVE_OUT', now),
      ),
    ]),
  );
  const found = await known(organizationId, [...staysOf.values()].flat(), client, zone);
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
  person: Pick<Person, 'organizationId' | 'side' | 'id' | 'zone'>,
  leaseId: string,
  { client = db, now = new Date() }: Options = {},
): Promise<ConditionLine[]> {
  const { organizationId, side } = person;
  const leases = await client.lease.findMany({
    where: { organizationId, unit: { leases: { some: { id: leaseId, organizationId } } } },
    select: named,
  });
  const stay = stayWith(leases, leaseId);
  const found = (await known(organizationId, [stay], client, person.zone)).get(stay)!;
  const began = stay.length > 0 && hasStarted(stay[0], now);
  return (['MOVE_IN', 'MOVE_OUT'] as const)
    .filter((at) => mayOpen(person, stay, at, now))
    .flatMap((at) =>
      lineOf(stay, at, found, now, side === 'LANDLORD' && (at === 'MOVE_IN' || began)),
    )
    .map((line) => ({ ...line, leaseId }));
}
