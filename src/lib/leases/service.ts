import type { Prisma, PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { finishTerms } from '@/lib/lease-create/lease-terms';
import { rentMonthOn, type LedgerCharge, type RentSchedule } from '@/lib/ledger/core';
import { chargesAgain, ensureLeaseSetupCharges } from '@/lib/ledger/lease-setup';
import { termLabel } from '@/lib/ledger/statement';
import { firstRent, leaseTerms, takenOver } from '@/lib/ledger/store';
import { formatDate } from '@/lib/properties/format';
import { recordLeaseEvents } from './events';
import { beforeEnd, closeLease, leavingProblem } from './close';
import { nextLeaseStart, overlaps, type LeaseWindow } from './core';
import { goesOn, goOnTogether, lastDay, neverStarted, onLease } from './current';
import { LeaseServiceError } from './error';
import { fitRent } from './rent';
import { keepSettings } from './settings';

export { leaseProblems, LeaseServiceError } from './error';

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
  const people = { tenants: onLease, formerTenants: onLease };
  const before = await tx.lease.findMany({
    where: {
      organizationId,
      unitId,
      status: 'ACTIVE',
      id: { not: id },
      startDate: { lt: startDate },
    },
    include: people,
  });
  if (!before.length) return;
  const next = await tx.lease.findFirst({ where: { id, organizationId }, include: people });
  if (!next) throw new LeaseServiceError('Lease not found.');
  const rentFromNext = (prorateFirstMonth: boolean) =>
    firstRent({ ...next, startDate, prorateFirstMonth });
  const nextRent = rentFromNext(next.prorateFirstMonth && (!moved || chargesAgain(startDate, now)));
  for (const lease of before) {
    const same = goOnTogether(lease, { ...next, startDate });
    if (!goesOn(lease) && !same) continue;
    const after = takenOver(lease, { ...next, startDate }, same ? nextRent : null);
    const terms: RentSchedule = { ...leaseTerms(lease), ...after };
    const paid = await fitRent(tx, organizationId, terms, { from: startDate, now });
    const last = paid.filter(({ dueDate }) => same || dueDate >= startDate).at(-1);
    if (!last) continue;
    if (again) throw paidRent(last, 'the lease before it');
    const until = last.coversThrough ?? rentMonthOn(terms, last.dueDate).until;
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

export const paidRent = (
  { dueDate }: LedgerCharge,
  where: string,
  way?: string,
  field = 'startDate',
) =>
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
        await keepSettings(tx, organizationId, lease.id);
        await ensureLeaseSetupCharges(tx, organizationId, lease.id);
      }
      await recordLeaseEvents(tx, organizationId, lease.id, [{ kind: 'CREATED' }]);
      return lease;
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
  await keepSettings(tx, organizationId, leaseId);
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
