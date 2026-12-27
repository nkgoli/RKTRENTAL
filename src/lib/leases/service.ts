import type { Prisma, PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { finishTerms, refreshLeaseTerms, storedDraft } from '@/lib/lease-create/lease-terms';
import {
  rentMonth,
  rentStartsOn,
  toCents,
  type LedgerCharge,
  type RentSchedule,
} from '@/lib/ledger/core';
import { correctDeposit } from '@/lib/ledger/held-deposit';
import {
  chargesAgain,
  ensureFirstRent,
  ensureLeaseSetupCharges,
  heldDeposits,
} from '@/lib/ledger/lease-setup';
import { termLabel } from '@/lib/ledger/statement';
import { homeLeases, leaseTerms, rentSchedule, shareTenants, takenOver } from '@/lib/ledger/store';
import { formatDate } from '@/lib/properties/format';
import { recordLeaseEvents } from './events';
import { beforeEnd, closeLease, leavingProblem } from './close';
import { nextLeaseStart, overlaps, renewalEnd, renewedLeaseId, type LeaseWindow } from './core';
import { goesOn, lastDay, neverStarted } from './current';
import { startAfter } from './next';
import { fitRent, moveSetupCharges } from './rent';

export class LeaseServiceError extends Error {
  constructor(
    message: string,
    readonly field?: string,
  ) {
    super(message);
    this.name = 'LeaseServiceError';
  }
}

/** What a form says of it, beside the field it is about. The home itself is no field of a form. */
export function leaseProblems(error: unknown): {
  problems: Partial<Record<string, string>>;
  message?: string;
} {
  if (!(error instanceof LeaseServiceError)) throw error;
  return error.field && error.field !== 'unitId'
    ? { problems: { [error.field]: error.message } }
    : { problems: {}, message: error.message };
}

export type Terms = LeaseWindow & {
  monthlyRent: string;
  deposit: string;
  lateFee: string;
  graceDays: number;
  rentDueDay?: number;
  prorateFirstMonth?: boolean;
  prorateLastMonth?: boolean;
  moveInFee?: string;
  petDeposit?: string;
};

export function overlapError(error: unknown): never {
  if (
    error instanceof Error &&
    /Lease_no_overlapping_active|violates exclusion constraint/.test(error.message)
  ) {
    throw new LeaseServiceError(
      'This unit already has an active lease during those dates.',
      'startDate',
    );
  }
  throw error;
}

/** Updating the unit row locks it until commit, serializing lease mutations for this unit. */
export async function lockUnit(
  tx: Prisma.TransactionClient,
  organizationId: string,
  unitId: string,
) {
  const { count } = await tx.unit.updateMany({
    where: { id: unitId, organizationId, status: { not: 'ARCHIVED' } },
    data: { updatedAt: new Date() },
  });
  if (!count) throw new LeaseServiceError('Unit not found or archived.', 'unitId');
}

export async function assertAvailable(
  tx: Prisma.TransactionClient,
  organizationId: string,
  unitId: string,
  proposed: LeaseWindow,
  exceptId?: string,
) {
  const active = await tx.lease.findMany({
    where: {
      organizationId,
      unitId,
      status: 'ACTIVE',
      ...(exceptId ? { id: { not: exceptId } } : {}),
    },
    select: { startDate: true, endDate: true },
  });
  if (active.some((lease) => overlaps(lease, proposed))) {
    throw new LeaseServiceError(
      'This unit already has an active lease during those dates.',
      'startDate',
    );
  }
}

/** Whoever has a home today moved in after everybody who has left it. */
export async function assertAfterOthers(
  tx: Prisma.TransactionClient,
  organizationId: string,
  unitId: string,
  startDate: Date,
) {
  const over = await tx.lease.findMany({
    where: { organizationId, unitId, status: { in: ['ENDED', 'TERMINATED'] } },
    select: {
      status: true,
      startDate: true,
      endDate: true,
      term: true,
      moveOutDate: true,
      tenants: {
        select: { tenant: { select: { name: true } } },
        orderBy: { isPrimary: 'desc' },
        take: 1,
      },
    },
  });
  const [last] = over
    .filter((lease) => !neverStarted(lease))
    .map((lease) => ({ until: lastDay(lease), name: lease.tenants[0]?.tenant.name }))
    .sort((a, b) => b.until.getTime() - a.until.getTime());
  if (last && startDate < last.until)
    throw new LeaseServiceError(
      `${last.name ? `${last.name}’s` : 'The last'} lease ended ${formatDate(last.until)}.`,
      'startDate',
    );
}

/**
 * A lease takes its home over on its first day. From then on rent is its own to charge, also where the
 * lease before it has been charged for that day or later by now: one that goes on from month to month
 * can be. The same people pay for each day once, so what they pay for the first days of the new lease
 * comes off the old one. Rent that somebody has paid stays where it is, and the start has to fit it.
 */
export async function takeOver(
  tx: Prisma.TransactionClient,
  organizationId: string,
  { id, unitId, startDate }: { id: string; unitId: string; startDate: Date },
  {
    moved = false,
    again = false,
    now = new Date(),
  }: {
    moved?: boolean;
    /** It had been called off, so its start is not what somebody is choosing right now. */
    again?: boolean;
    now?: Date;
  } = {},
): Promise<void> {
  const tenants = { select: { tenantId: true } };
  const before = await tx.lease.findMany({
    where: {
      organizationId,
      unitId,
      status: 'ACTIVE',
      id: { not: id },
      startDate: { lt: startDate },
    },
    include: { tenants },
  });
  if (!before.length) return;
  const next = await tx.lease.findFirst({ where: { id, organizationId }, include: { tenants } });
  if (!next) throw new LeaseServiceError('Lease not found.');
  const rentFromNext = (prorateFirstMonth: boolean) =>
    rentStartsOn({
      startDate,
      rentDueDay: next.rentDueDay,
      prorateFirstMonth,
      chargedFrom: next.chargedFrom,
    });
  const nextRent = rentFromNext(next.prorateFirstMonth && (!moved || chargesAgain(startDate, now)));
  for (const lease of before) {
    const same = shareTenants(lease, next);
    if (!goesOn(lease) && !same) continue;
    const after = takenOver(lease, { ...next, startDate }, same ? nextRent : null);
    const terms: RentSchedule = { ...leaseTerms(lease), ...after };
    const paid = await fitRent(tx, organizationId, terms, { from: startDate, now });
    const last = paid.filter(({ dueDate }) => same || dueDate >= startDate).at(-1);
    if (!last) continue;
    if (again) throw paidRent(last, 'the lease before it');
    const until = last.coversThrough ?? rentMonth(last.dueDate, lease.rentDueDay).until;
    const free = `${formatDate(nextLeaseStart(until))} or later`;
    if (same && goesOn(lease) && next.chargedFrom)
      throw paidRent(last, 'the current lease', `Charge rent from ${free}`, 'chargedFrom');
    const orLater = `Start on ${free}`;
    const orFree = !moved && nextRent <= until && rentFromNext(false) > until;
    throw paidRent(
      last,
      'the current lease',
      orFree ? `${orLater}, or turn off Prorate first month` : orLater,
    );
  }
}

const paidRent = ({ dueDate }: LedgerCharge, where: string, way?: string, field = 'startDate') =>
  new LeaseServiceError(
    `Rent for ${termLabel(dueDate, dueDate)} is paid on ${where}.${way ? ` ${way}.` : ''}`,
    field,
  );

export async function createLease(
  organizationId: string,
  unitId: string,
  tenantId: string,
  terms: Terms,
  status: 'DRAFT' | 'ACTIVE' = 'DRAFT',
  client: PrismaClient = db,
) {
  return client
    .$transaction(async (tx) => {
      await lockUnit(tx, organizationId, unitId);
      const tenant = await tx.tenant.findFirst({
        where: { id: tenantId, organizationId },
        select: { id: true },
      });
      if (!tenant) throw new LeaseServiceError('Tenant not found.', 'tenantId');
      if (status === 'ACTIVE') await assertAvailable(tx, organizationId, unitId, terms);
      const lease = await tx.lease.create({
        data: {
          organizationId,
          unitId,
          ...terms,
          status,
        },
        select: { id: true },
      });
      await tx.leaseTenant.create({
        data: { organizationId, leaseId: lease.id, tenantId, isPrimary: true },
      });
      if (status === 'ACTIVE')
        await tx.unit.updateMany({
          where: { id: unitId, organizationId },
          data: { status: 'OCCUPIED' },
        });
      if (status === 'ACTIVE') {
        await takeOver(tx, organizationId, { id: lease.id, unitId, startDate: terms.startDate });
        await ensureLeaseSetupCharges(tx, organizationId, lease.id);
      }
      await recordLeaseEvents(tx, organizationId, lease.id, [{ kind: 'CREATED' }]);
      return lease;
    })
    .catch(overlapError);
}

export async function renewLease(
  organizationId: string,
  leaseId: string,
  terms?: Terms,
  client: PrismaClient = db,
  now = new Date(),
) {
  return client.$transaction(async (tx) => {
    const source = await tx.lease.findFirst({
      where: { id: leaseId, organizationId, status: 'ACTIVE' },
      include: { tenants: true },
    });
    if (!source) throw new LeaseServiceError('Only an active lease can be renewed.');
    await lockUnit(tx, organizationId, source.unitId);
    if (terms && terms.startDate < nextLeaseStart(source.endDate)) {
      throw new LeaseServiceError('Renewal must begin after the current lease ends.', 'startDate');
    }
    const startDate = startAfter(source, now);
    const created = await tx.lease.create({
      data: {
        organizationId,
        unitId: source.unitId,
        startDate: terms?.startDate ?? startDate,
        endDate: terms?.endDate ?? renewalEnd(startDate),
        monthlyRent: terms?.monthlyRent ?? source.monthlyRent,
        deposit: terms?.deposit ?? source.deposit,
        lateFee: terms?.lateFee ?? source.lateFee,
        graceDays: terms?.graceDays ?? source.graceDays,
        rentDueDay: terms?.rentDueDay ?? source.rentDueDay,
        prorateFirstMonth: terms?.prorateFirstMonth ?? source.prorateFirstMonth,
        prorateLastMonth: terms?.prorateLastMonth ?? source.prorateLastMonth,
        moveInFee: terms?.moveInFee ?? '0.00',
        petDeposit: terms?.petDeposit ?? '0.00',
        status: 'DRAFT',
        termsSnapshot: { renewsLeaseId: source.id },
      },
      select: { id: true },
    });
    if (source.tenants.length) {
      await tx.leaseTenant.createMany({
        data: source.tenants.map((t) => ({
          organizationId,
          leaseId: created.id,
          tenantId: t.tenantId,
          isPrimary: t.isPrimary,
        })),
      });
    }
    return created;
  });
}

/**
 * Marked signed with no signing record of its own, so nothing could show what was agreed to once
 * its terms changed. The database refuses it too.
 */
export const termsLocked = (lease: { eSignStatus: string; agreements?: unknown[] }) =>
  lease.eSignStatus === 'SIGNED' && !lease.agreements?.length;

/** Whether these terms say anything the lease does not already say. */
const changes = (lease: Record<string, unknown>, terms: Terms): boolean =>
  Object.entries(terms).some(([key, next]) => {
    const now = lease[key];
    if (next === undefined) return false;
    if (next instanceof Date) return !(now instanceof Date) || next.getTime() !== now.getTime();
    return typeof next === 'string' ? toCents(next) !== toCents(String(now ?? 0)) : next !== now;
  });

export async function updateLeaseTerms(
  organizationId: string,
  leaseId: string,
  terms: Terms,
  client: PrismaClient = db,
  now = new Date(),
) {
  return client
    .$transaction(async (tx) => {
      const lease = await tx.lease.findFirst({
        where: { id: leaseId, organizationId },
        include: {
          agreements: { select: { id: true }, take: 1 },
          draft: { select: { data: true } },
          unit: { select: { leases: homeLeases } },
        },
      });
      if (!lease) throw new LeaseServiceError('Lease not found.');
      if (lease.status !== 'DRAFT' && lease.status !== 'ACTIVE')
        throw new LeaseServiceError('Only draft or active lease terms can be edited.');
      if (!changes(lease, terms)) return;
      if (termsLocked(lease))
        throw new LeaseServiceError('This lease is signed. Renew it to change its terms.');
      await lockUnit(tx, organizationId, lease.unitId);
      const { startDate, endDate } = terms;
      const active = lease.status === 'ACTIVE';
      const moved = active && startDate.getTime() !== lease.startDate.getTime();
      if (active) await assertAvailable(tx, organizationId, lease.unitId, terms, lease.id);
      if (moved && startDate < lease.startDate)
        await assertAfterOthers(tx, organizationId, lease.unitId, startDate);
      if (moved) await takeOver(tx, organizationId, { ...lease, startDate }, { moved, now });
      if (moved || (active && endDate.getTime() !== lease.endDate.getTime())) {
        const paid = await fitRent(tx, organizationId, rentSchedule({ ...lease, ...terms }), {
          now,
        });
        const early = paid.find(({ dueDate }) => dueDate < startDate);
        if (early)
          throw paidRent(early, 'this lease', `Start on ${formatDate(early.dueDate)} or earlier`);
      }
      // Rent that was charged from its first day on still is, unless that was months ago.
      const { chargedFrom } = lease;
      const sooner =
        moved &&
        chargedFrom &&
        chargedFrom <= lease.startDate &&
        startDate < chargedFrom &&
        chargesAgain(startDate, now);
      const { count } = await tx.lease.updateMany({
        where: { id: leaseId, organizationId, status: { in: ['DRAFT', 'ACTIVE'] } },
        data: { ...terms, ...(sooner ? { chargedFrom: startDate } : {}) },
      });
      if (!count) throw new LeaseServiceError('Lease not found.');
      // Nobody signed these terms here, so another deposit is one that was entered wrong.
      if (active && lease.eSignStatus === 'SIGNED_ELSEWHERE') {
        const renewed = renewedLeaseId(lease);
        await correctDeposit(tx, organizationId, lease, terms, now, {
          fromBefore: (await heldDeposits(tx, organizationId, renewed)).deposit,
          wasPaid: !renewed && !storedDraft(lease),
        });
      }
      if (moved) {
        await moveSetupCharges(tx, organizationId, leaseId, startDate);
        await ensureFirstRent(tx, organizationId, leaseId, now);
      }
      // The wording quotes these numbers, so it changes with them.
      await refreshLeaseTerms(tx, organizationId, leaseId);
    })
    .catch(overlapError);
}

/** Makes a finished draft the lease of its home. */
export async function startDraft(
  tx: Prisma.TransactionClient,
  organizationId: string,
  leaseId: string,
): Promise<void> {
  const lease = await tx.lease.findFirst({
    where: { id: leaseId, organizationId },
    select: { id: true, unitId: true, startDate: true, endDate: true, status: true },
  });
  if (!lease) throw new LeaseServiceError('Lease not found.');
  if (lease.status !== 'DRAFT') throw new LeaseServiceError('Only a draft lease can be activated.');
  await lockUnit(tx, organizationId, lease.unitId);
  await assertAvailable(tx, organizationId, lease.unitId, lease);
  const unfinished = await finishTerms(tx, organizationId, leaseId);
  if (unfinished) throw new LeaseServiceError(`Finish this lease first. ${unfinished}`);
  // A draft deleted while this waited for the unit lock is not resurrected.
  const { count } = await tx.lease.updateMany({
    where: { id: leaseId, organizationId, status: 'DRAFT' },
    data: { status: 'ACTIVE' },
  });
  if (!count) throw new LeaseServiceError('Only a draft lease can be activated.');
  await tx.unit.updateMany({
    where: { id: lease.unitId, organizationId },
    data: { status: 'OCCUPIED' },
  });
  await takeOver(tx, organizationId, lease);
  await ensureLeaseSetupCharges(tx, organizationId, leaseId);
}

export const activateLease = (
  organizationId: string,
  leaseId: string,
  client: PrismaClient = db,
): Promise<void> =>
  client.$transaction((tx) => startDraft(tx, organizationId, leaseId)).catch(overlapError);

export async function terminateLease(
  organizationId: string,
  leaseId: string,
  client: PrismaClient = db,
  today = new Date(),
  left?: Date,
  actorName?: string,
) {
  return client.$transaction(async (tx) => {
    const lease = await tx.lease.findFirst({
      where: { id: leaseId, organizationId },
      include: { agreements: { select: { id: true }, take: 1 } },
    });
    if (!lease) throw new LeaseServiceError('Lease not found.');
    // A draft that was sent before keeps that record, so it is closed instead of deleted. Leaving on
    // its first day says that it never began.
    if (lease.status === 'DRAFT' && lease.agreements?.length) {
      const { count } = await tx.lease.updateMany({
        where: { id: leaseId, organizationId, status: 'DRAFT' },
        data: {
          status: 'TERMINATED',
          moveOutDate: lease.startDate,
          beforeEnd: beforeEnd({ ...lease, status: 'DRAFT' }, [], today),
        },
      });
      if (!count) throw new LeaseServiceError('This has changed. Reload the page.');
      await recordLeaseEvents(tx, organizationId, leaseId, [
        { kind: 'NOTE', actorName, message: 'Draft discarded' },
      ]);
      return;
    }
    if (lease.status !== 'ACTIVE')
      throw new LeaseServiceError('Only an active lease can be terminated.');
    const problem = left && leavingProblem(lease, left, today);
    if (problem) throw new LeaseServiceError(problem, 'left');
    await lockUnit(tx, organizationId, lease.unitId);
    await closeLease(tx, organizationId, lease, 'TERMINATED', today, left, actorName);
  });
}
