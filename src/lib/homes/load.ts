import type { DocumentKind, PrismaClient } from '@prisma/client';
import type { Viewer } from '@/lib/auth/areas';
import { inShort, tenantAutopays } from '@/lib/autopay/office';
import { conditionsIn } from '@/lib/condition/load';
import { depositLines } from '@/lib/deposits/load';
import { db } from '@/lib/db/client';
import {
  addMonths,
  computeBalance,
  dueBy,
  isPastGrace,
  lateRentCents,
  monthKey,
  monthRent,
  monthStart,
  onItsWay,
  toCents,
  type LedgerCharge,
  type LedgerPayment,
} from '@/lib/ledger/core';
import { applyPayments, type AppliedPayment } from '@/lib/ledger/statement';
import {
  ensureRentCharges,
  shareTenants,
  toLedgerCharge,
  toLedgerPayment,
  unsettled,
} from '@/lib/ledger/store';
import { draftRenewalSources } from '@/lib/lease-create/delete-draft';
import { leftOver } from '@/lib/leasing/left';
import { offersOn } from '@/lib/leasing/offers';
import { agreementText } from '@/lib/leases/core';
import {
  currentLease,
  hasStarted,
  leaseAfter,
  monthlySince,
  neverStarted,
  onLease,
  runsThrough,
} from '@/lib/leases/current';
import { openParts, openSince } from '@/lib/listings/offered';
import type { Noted } from '@/lib/notes/core';
import { notesIn } from '@/lib/notes/store';
import { ARRIVED } from '@/lib/notifications/reminder-pace';
import { dayIn, todayIn } from '@/lib/reader-day';
import { OUT } from '@/lib/screening/policy';
import { floorPlan, tileNumbers } from './plan';
import { homesFor } from './seen';
import type { Draft, Home, HomeLease, Homes, MonthMark, OpenRepair, Site } from './types';

const day = (date: Date) => date.toISOString().slice(0, 10);
const cents = (applied: AppliedPayment[] = []) =>
  applied.reduce((sum, { amountCents }) => sum + amountCents, 0);

const homesQuery = (organizationId: string, unitIds?: string[]) => ({
  where: { organizationId, archivedAt: null, units: unitIds && { some: { id: { in: unitIds } } } },
  select: {
    id: true,
    name: true,
    type: true,
    units: {
      where: { status: { not: 'ARCHIVED' as const } },
      select: {
        id: true,
        number: true,
        isImplicit: true,
        floor: true,
        listedRent: true,
        marketRent: true,
      },
    },
  },
  orderBy: { name: 'asc' as const },
});

/** Every lease a home's rent of the last twelve months can be on. */
const loadLeases = (organizationId: string, unitIds: string[], since: Date, client: PrismaClient) =>
  client.lease.findMany({
    where: {
      organizationId,
      unitId: { in: unitIds },
      OR: [
        { status: 'ACTIVE' },
        { status: { in: ['ENDED', 'TERMINATED'] }, endDate: { gte: since } },
      ],
    },
    omit: agreementText,
    include: {
      tenants: {
        select: {
          ...onLease.select,
          tenant: { select: { id: true, name: true, phone: true, email: true } },
        },
        orderBy: [{ isPrimary: 'desc' }, { tenant: { name: 'asc' } }],
      },
      formerTenants: onLease,
    },
    orderBy: { startDate: 'asc' },
  });
type LeaseRow = Awaited<ReturnType<typeof loadLeases>>[number];
type Ledger = { charges: LedgerCharge[]; payments: LedgerPayment[] };

/** How a month's rent on a lease went, or null where none was charged. */
function monthMark(
  lease: Pick<LeaseRow, 'id' | 'graceDays'>,
  { charges }: Ledger,
  month: string,
  settled: Map<LedgerCharge, AppliedPayment[]>,
  sent: Map<LedgerCharge, AppliedPayment[]>,
  now: Date,
): MonthMark | null {
  const worst: MonthMark[] = ['late', 'due', 'way', 'slow', 'paid'];
  const marks = monthRent(lease.id, month, charges)
    .filter(({ amountCents }) => amountCents > 0)
    .map((charge): MonthMark => {
      const paid = settled.get(charge) ?? [];
      if (cents(paid) >= charge.amountCents) {
        const last = paid.at(-1)?.date;
        return last && isPastGrace(charge, lease.graceDays, last) ? 'slow' : 'paid';
      }
      if (cents(sent.get(charge)) >= charge.amountCents) return 'way';
      return isPastGrace(charge, lease.graceDays, now) ? 'late' : 'due';
    });
  return worst.find((mark) => marks.includes(mark)) ?? null;
}

/** What is open on a lease today, and what that means for the colour of its home. */
function rentNow(
  lease: Pick<LeaseRow, 'id' | 'graceDays'>,
  { charges, payments }: Ledger,
  month: string,
  now: Date,
): Pick<Home, 'state' | 'openCents' | 'owesCents' | 'dueCents' | 'gotCents' | 'lateSince'> {
  const open = computeBalance(charges, payments, now);
  const withSent = computeBalance(charges, onItsWay(payments), now);
  const rent = monthRent(lease.id, month, charges);
  const dueCents = rent.reduce((sum, { amountCents }) => sum + amountCents, 0);
  const paidFor = (some: LedgerCharge[], money: LedgerPayment[], asOf?: Date) => {
    const applied = applyPayments(charges, money, asOf);
    return some.reduce((sum, charge) => sum + cents(applied.get(charge)), 0);
  };
  const sums = {
    dueCents,
    gotCents: paidFor(rent, payments),
    owesCents: withSent.outstandingCents,
    lateSince: null,
  };
  const late = lateRentCents(withSent.allocations, lease.graceDays, now);
  if (late > 0) {
    // Late fees are due later than the rent they are for.
    const since = withSent.allocations.find(
      (one) => one.outstandingCents > 0 && lateRentCents([one], lease.graceDays, now) > 0,
    );
    return { ...sums, state: 'late', openCents: late, lateSince: day(dueBy(since!.charge)) };
  }
  // Rent of this month that only comes due later in it is no more than due.
  const ahead = rent.filter(({ dueDate }) => dueDate > now);
  const openAhead = (money: LedgerPayment[]) =>
    ahead.reduce((sum, { amountCents }) => sum + amountCents, 0) - paidFor(ahead, money, now);
  const openCents = withSent.outstandingCents + openAhead(onItsWay(payments));
  if (openCents > 0) return { ...sums, state: 'due', openCents };
  const sentCents = open.outstandingCents + openAhead(payments);
  if (sentCents > 0) return { ...sums, state: 'way', openCents: sentCents };
  return { ...sums, state: dueCents > 0 ? 'paid' : 'none', openCents: 0 };
}

/** The lease that lives in a home today, with its dates as they are known now. */
function leaseOf(
  lease: LeaseRow,
  home: LeaseRow[],
  now: Date,
  offer: HomeLease['offer'],
): HomeLease {
  const after = leaseAfter({ endDate: lease.endDate, unit: { leases: home } });
  const monthly = monthlySince(lease, now, after?.startDate);
  const lastDay = (row: LeaseRow, next: Date | null) => {
    const through = runsThrough(row, next);
    if (through) return day(through);
    return monthlySince(row, now, next) ? null : day(row.endDate);
  };
  return {
    id: lease.id,
    from: day(lease.startDate),
    to: lastDay(lease, after?.startDate ?? null),
    monthly: monthly && day(monthly),
    leaves: lease.moveOutDate && day(lease.moveOutDate),
    next: after && {
      id: after.id,
      from: day(after.startDate),
      to: lastDay(after, null),
      same: shareTenants(lease, after),
      who: after.tenants[0]?.tenant.name ?? '',
    },
    offer,
  };
}

const FILES: DocumentKind[] = ['LEASE', 'ADDENDUM', 'DISCLOSURE', 'NOTICE', 'INSPECTION', 'OTHER'];

type Which = { unitIds?: string[]; client?: PrismaClient };

/**
 * Every home of a landlord, in its building and on its floor, with what its tile and its panel show
 * to whoever looks. With `unitIds`, only these homes; their buildings then hold no others.
 */
export const loadHomes = async (who: Viewer, now = new Date(), which: Which = {}): Promise<Homes> =>
  homesFor(who, await readHomes(who, now, which));

async function readHomes(
  { organizationId, zone }: Viewer,
  now: Date,
  { unitIds, client = db }: Which,
): Promise<Homes> {
  /** The day something happened, for whoever reads of it. */
  const local = (moment: Date) => dayIn(zone, moment);
  await ensureRentCharges(organizationId, now, client);
  const month = monthKey(now);
  const months = Array.from({ length: 12 }, (_, index) => addMonths(month, index - 11));
  const buildings = await client.property.findMany(homesQuery(organizationId, unitIds));
  const wanted = unitIds && new Set(unitIds);
  const ids = buildings.flatMap(({ units }) =>
    units.flatMap(({ id }) => (!wanted || wanted.has(id) ? [id] : [])),
  );
  const inHome = { organizationId, unitId: { in: ids } };
  const leases = await loadLeases(organizationId, ids, monthStart(months[0]), client);
  const onLease = { organizationId, leaseId: { in: leases.map(({ id }) => id) } };
  const onSite = { organizationId, propertyId: { in: buildings.map(({ id }) => id) } };
  const thisYear = {
    gte: monthStart(`${month.slice(0, 4)}-01`),
    lt: monthStart(addMonths(month, 1)),
  };
  const [
    charges,
    payments,
    listings,
    questions,
    repairs,
    drafts,
    applicants,
    files,
    photos,
    reminders,
    offers,
    autopays,
    conditions,
    deposits,
    notes,
    costs,
    otherIncome,
  ] = await Promise.all([
    client.charge.findMany({ where: { ...onLease, ...unsettled } }),
    client.payment.findMany({
      where: { ...onLease, status: { in: ['SUCCEEDED', 'PENDING'] } },
      orderBy: { createdAt: 'asc' },
    }),
    client.listing.findMany({
      where: { ...inHome, openSince: { not: null } },
      select: { unitId: true, ...openParts },
    }),
    client.listingQuestion.findMany({
      where: { organizationId, answeredAt: null, listing: { unitId: { in: ids } } },
      select: { createdAt: true, listing: { select: { unitId: true } } },
      orderBy: { createdAt: 'asc' },
    }),
    client.maintenanceRequest.findMany({
      where: {
        organizationId,
        status: { in: ['NEW', 'ASSIGNED', 'IN_PROGRESS'] },
        // What is broken in none of its homes is the building's own.
        OR: [
          { unitId: inHome.unitId },
          ...(wanted ? [] : [{ unitId: null, propertyId: { in: buildings.map(({ id }) => id) } }]),
        ],
      },
      select: {
        id: true,
        unitId: true,
        propertyId: true,
        title: true,
        priority: true,
        status: true,
        vendorName: true,
        createdAt: true,
        bookedFor: true,
      },
      orderBy: { createdAt: 'desc' },
    }),
    client.lease.findMany({
      where: { ...inHome, status: 'DRAFT', draft: { isNot: null } },
      select: {
        id: true,
        unitId: true,
        startDate: true,
        updatedAt: true,
        tenants: {
          select: { tenant: { select: { name: true } } },
          orderBy: { isPrimary: 'desc' },
          take: 1,
        },
      },
      orderBy: { updatedAt: 'asc' },
    }),
    client.application.findMany({
      where: { ...inHome, status: { notIn: OUT } },
      select: {
        id: true,
        unitId: true,
        status: true,
        applicantName: true,
        applicantEmail: true,
        promotedTenantId: true,
        appliedAt: true,
        decidedAt: true,
      },
      orderBy: [{ decidedAt: 'asc' }, { appliedAt: 'asc' }, { id: 'asc' }],
    }),
    client.document.findMany({
      where: {
        organizationId,
        kind: { in: FILES },
        OR: [{ unitId: { in: ids } }, { leaseId: onLease.leaseId }],
      },
      select: {
        id: true,
        name: true,
        unitId: true,
        leaseId: true,
        depositLetterOf: { select: { id: true } },
      },
      orderBy: { createdAt: 'desc' },
    }),
    client.document.groupBy({
      by: ['unitId'],
      where: { ...inHome, kind: 'PHOTO', maintenancePhoto: null },
      _count: { _all: true },
    }),
    client.paymentReminderPreview.groupBy({
      by: ['leaseId'],
      where: {
        ...onLease,
        dispatchedAt: { gte: monthStart(addMonths(month, -1)) },
        attempts: { some: { status: { in: ARRIVED } } },
      },
      _max: { dispatchedAt: true },
    }),
    offersOn(organizationId, onLease.leaseId.in, client, zone),
    tenantAutopays(organizationId, now, {
      client,
      leaseIds: unitIds && leases.flatMap(({ id, status }) => (status === 'ACTIVE' ? id : [])),
    }),
    conditionsIn(organizationId, ids, { client, now, zone }),
    depositLines(organizationId, ids, { client, now, zone }),
    notesIn(
      organizationId,
      buildings.map(({ id }) => id),
      { client, zone },
    ),
    client.expense.groupBy({
      by: ['propertyId', 'unitId'],
      where: { ...onSite, occurredOn: thisYear },
      _sum: { amount: true },
    }),
    client.otherIncome.groupBy({
      by: ['propertyId', 'unitId'],
      where: { ...onSite, receivedOn: thisYear },
      _sum: { amount: true },
    }),
  ]);
  const renewed = await draftRenewalSources(
    organizationId,
    drafts.map(({ id }) => id),
    client,
  );
  const chargesOf = Map.groupBy(charges, ({ leaseId }) => leaseId);
  const paymentsOf = Map.groupBy(payments, ({ leaseId }) => leaseId);
  const ledgers = new Map(
    leases.map(({ id }): [string, Ledger] => [
      id,
      {
        charges: (chargesOf.get(id) ?? []).map(toLedgerCharge),
        payments: (paymentsOf.get(id) ?? []).map(toLedgerPayment),
      },
    ]),
  );
  const leasesOf = Map.groupBy(leases, ({ unitId }) => unitId);
  const repairsIn = Map.groupBy(repairs, ({ unitId, propertyId }) => unitId ?? propertyId);
  const repairsOf = (place: string): OpenRepair[] =>
    (repairsIn.get(place) ?? []).map(({ id, title, priority, status, ...repair }) => ({
      id,
      title,
      urgent: priority === 'URGENT',
      status: status as OpenRepair['status'],
      vendor: repair.vendorName,
      since: local(repair.createdAt),
      bookedFor: repair.bookedFor && day(repair.bookedFor),
    }));
  const notesOf = (place: string): Noted => notes.get(place) ?? { notes: [], noteCount: 0 };
  const draftOf = new Map(
    drafts.map(({ id, unitId, startDate, updatedAt, tenants }): [string, Draft] => [
      unitId,
      {
        id,
        from: day(startDate),
        who: tenants[0]?.tenant.name ?? '',
        edited: local(updatedAt),
        renews: renewed.has(id),
      },
    ]),
  );
  const applicantsOf = Map.groupBy(applicants, ({ unitId }) => unitId);
  const questionsOf = Map.groupBy(questions, ({ listing }) => listing.unitId);
  const listedOf = new Map(listings.map((listing) => [listing.unitId, openSince(listing)]));
  const remindedOf = new Map(reminders.map((row) => [row.leaseId, row._max.dispatchedAt]));
  const photosOf = new Map(photos.map((row) => [row.unitId, row._count._all]));
  const moneyOf = (which: { propertyId: string } | { unitId: string }) => {
    const sum = (rows: typeof costs | typeof otherIncome) =>
      rows
        .filter((row) =>
          'unitId' in which ? row.unitId === which.unitId : row.propertyId === which.propertyId,
        )
        .reduce((total, { _sum }) => total + toCents(_sum.amount ?? 0), 0);
    return { spentCents: sum(costs), otherIncomeCents: sum(otherIncome) };
  };

  /** Who has the home now, or who gets it next. */
  const livingIn = (unitId: string) => {
    const home = leasesOf.get(unitId) ?? [];
    const active = home.filter(({ status }) => status === 'ACTIVE');
    const lease = currentLease(active, now);
    return lease && hasStarted(lease, now) ? { home, lease } : { home, starts: lease };
  };

  /** Who wants the home next. Whoever applied or asked before its last lease began is history. */
  function wantedBy(
    unitId: string,
    home: LeaseRow[],
  ): Pick<Home, 'applicants' | 'applied' | 'chosen' | 'leftOver' | 'listed' | 'asked'> {
    const last = home.findLast((lease) => hasStarted(lease, now) && !neverStarted(lease));
    const since = last?.startDate ?? new Date(0);
    const everybody = applicantsOf.get(unitId) ?? [];
    const left = leftOver(everybody, home, now);
    const all = everybody.filter(({ appliedAt }) => appliedAt >= since);
    const chosen = all.filter(({ status }) => status === 'APPROVED');
    const open = all.filter((one) => one.status !== 'APPROVED' && !left?.people.includes(one));
    const [first] = chosen;
    const listed = listedOf.get(unitId);
    const waiting = (questionsOf.get(unitId) ?? []).filter(({ createdAt }) => createdAt >= since);
    return {
      listed: listed ? local(listed) : null,
      asked: waiting.length ? { count: waiting.length, since: local(waiting[0].createdAt) } : null,
      applicants: open.length,
      applied: open.length
        ? local(new Date(Math.max(...open.map(({ appliedAt }) => appliedAt.getTime()))))
        : null,
      chosen: first
        ? {
            who:
              chosen.length > 1
                ? `${first.applicantName} +${chosen.length - 1}`
                : first.applicantName,
            on: local(first.decidedAt ?? first.appliedAt),
          }
        : null,
      leftOver: left && {
        people: left.people.map(({ id, applicantName: name }) => ({ id, name })),
        since: local(left.since),
      },
    };
  }

  function rented(home: LeaseRow[], lease: LeaseRow) {
    const stay = home.filter((other) => other === lease || shareTenants(other, lease));
    const marks = stay.map((own) => {
      const ledger = ledgers.get(own.id)!;
      const settled = applyPayments(ledger.charges, ledger.payments, now);
      const sent = applyPayments(ledger.charges, onItsWay(ledger.payments), now);
      return months.map((key) => monthMark(own, ledger, key, settled, sent, now));
    });
    // Another lease of the home can still have rent this month, before this one took over.
    const others = home
      .filter((other) => other !== lease && other.status === 'ACTIVE')
      .map((other) => rentNow(other, ledgers.get(other.id)!, month, now));
    const current = rentNow(lease, ledgers.get(lease.id)!, month, now);
    const reminded = remindedOf.get(lease.id);
    return {
      ...current,
      reminded: reminded ? local(reminded) : null,
      dueCents: others.reduce((sum, { dueCents }) => sum + dueCents, current.dueCents),
      gotCents: others.reduce((sum, { gotCents }) => sum + gotCents, current.gotCents),
      rentCents: toCents(lease.monthlyRent),
      people: lease.tenants.map(({ tenant }) => tenant),
      year: months.map(
        (_, index): MonthMark => marks.flatMap((own) => own[index] ?? []).at(-1) ?? 'none',
      ),
      autopay: lease.tenants.flatMap(({ tenantId }) =>
        autopays
          .filter((one) => one.unitId === lease.unitId && one.tenantId === tenantId)
          .map(inShort),
      ),
      lease: leaseOf(lease, home, now, offers.get(lease.id) ?? null),
      starts: null,
    };
  }

  const siteOf = ({ id, name, type }: (typeof buildings)[number]): Site => ({
    ...{ id, name },
    whole: type === 'MULTI_UNIT',
    repairs: repairsOf(id),
    ...moneyOf({ propertyId: id }),
    ...notesOf(id),
  });

  return {
    month,
    today: todayIn(zone, now),
    bare: buildings.filter(({ units }) => !units.length).map(siteOf),
    buildings: buildings.flatMap((building) => {
      const numbers = tileNumbers(building.units.map(({ number }) => number));
      const homes = building.units.flatMap((unit, index) => {
        if (wanted && !wanted.has(unit.id)) return [];
        const no = unit.isImplicit ? '' : numbers[index];
        const { home, lease, starts } = livingIn(unit.id);
        const own = new Set(home.map(({ id }) => id));
        const papers = files.filter(
          ({ unitId, leaseId }) => unitId === unit.id || (leaseId && own.has(leaseId)),
        );
        const seen: Home = {
          id: unit.id,
          no,
          name: no ? `${building.name} ${no}` : building.name,
          repairs: repairsOf(unit.id),
          ...notesOf(unit.id),
          draft: draftOf.get(unit.id) ?? null,
          condition: conditions.get(unit.id) ?? [],
          deposits: deposits.get(unit.id) ?? [],
          ...wantedBy(unit.id, home),
          files: papers.slice(0, 6).map(({ id, name, depositLetterOf }) => ({
            id,
            name,
            ...(depositLetterOf && { letter: true }),
          })),
          photos: photosOf.get(unit.id) ?? 0,
          // A house is all of its property.
          ...moneyOf(unit.isImplicit ? { propertyId: building.id } : { unitId: unit.id }),
          ...(lease
            ? rented(home, lease)
            : {
                state: 'vacant' as const,
                people: [],
                rentCents: toCents(unit.listedRent ?? unit.marketRent ?? 0),
                openCents: 0,
                lateSince: null,
                owesCents: 0,
                reminded: null,
                dueCents: 0,
                gotCents: 0,
                year: [],
                autopay: [],
                lease: null,
                starts: starts && {
                  id: starts.id,
                  from: day(starts.startDate),
                  who: starts.tenants[0]?.tenant.name ?? '',
                },
              }),
        };
        return [{ no, floor: unit.floor, seen }];
      });
      if (!homes.length) return [];
      const plan = floorPlan(homes);
      return [
        {
          ...siteOf(building),
          columns: plan.columns,
          homes: plan.homes.map(({ seen, row, column }) => ({ ...seen, row, column })),
        },
      ];
    }),
  };
}
