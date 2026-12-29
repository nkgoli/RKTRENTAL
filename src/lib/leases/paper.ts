import type { Prisma, PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { isSigned } from '@/lib/esign/types';
import { storedDraft } from '@/lib/lease-create/lease-terms';
import {
  baseRentOn,
  baseTerms,
  computeBalance,
  dayBefore,
  dueDayOn,
  isLeaseRent,
  onItsWay,
  rentMonthOn,
  toCents,
  type Cents,
} from '@/lib/ledger/core';
import { toLedgerCharge, toLedgerPayment } from '@/lib/ledger/store';
import { formatDate } from '@/lib/properties/format';
import { dateInput, renewedLeaseId } from './core';
import { currentLease, hasStarted, spanOf } from './current';
import { recordLeaseEvents } from './events';
import { freeAfter, startAfter } from './next';
import { LeaseServiceError, overlapError, startDraft } from './service';

/**
 * Leases and their papers. One can be signed by hand: after it was written here and printed, instead of
 * the copy that was sent for signature, or without the app knowing more of it than a file. Then it
 * counts as signed elsewhere, with the day where somebody says so.
 */

type Tx = Prisma.TransactionClient;
type Options = { client?: PrismaClient; now?: Date };

/** Locked as sending and signing lock it, so nobody signs a copy that is being taken back. */
async function lockedLease(tx: Tx, organizationId: string, leaseId: string) {
  await tx.$queryRaw`SELECT "id" FROM "Lease" WHERE "id" = ${leaseId} AND "organizationId" = ${organizationId} FOR UPDATE`;
  const lease = await tx.lease.findFirst({
    where: { id: leaseId, organizationId },
    select: {
      status: true,
      eSignStatus: true,
      signedAt: true,
      termsSnapshot: true,
      draft: { select: { data: true } },
      agreements: { where: { supersededAt: null }, select: { id: true, signedAt: true } },
    },
  });
  if (!lease) throw new LeaseServiceError('Lease not found.');
  return lease;
}

const takeBackCopies = (tx: Tx, organizationId: string, leaseId: string, now: Date) =>
  tx.leaseAgreement.updateMany({
    where: { organizationId, leaseId, supersededAt: null },
    data: { supersededAt: now },
  });

const EVERYONE = 'Everyone has signed this lease.';

/** They signed it on paper. A draft starts with that, and a copy that is out for signature is void. */
export async function signedOnPaper(
  organizationId: string,
  leaseId: string,
  signedOn: Date | null,
  actorName: string,
  { client = db, now = new Date() }: Options = {},
): Promise<void> {
  const where = { id: leaseId, organizationId };
  await client
    .$transaction(async (tx) => {
      const found = await tx.lease.findFirst({
        where,
        select: { status: true, termsSnapshot: true, draft: { select: { data: true } } },
      });
      if (found?.status === 'DRAFT') {
        await startDraft(tx, organizationId, leaseId);
        const renewed = renewedLeaseId(found);
        await recordLeaseEvents(tx, organizationId, leaseId, [
          renewed
            ? { kind: 'RENEWED', actorName }
            : { kind: 'CREATED', actorName, message: 'Lease started' },
        ]);
        if (renewed)
          await recordLeaseEvents(tx, organizationId, renewed, [{ kind: 'RENEWED', actorName }]);
      }
      const lease = await lockedLease(tx, organizationId, leaseId);
      if (lease.eSignStatus === 'SIGNED') throw new LeaseServiceError(EVERYONE);
      if (
        lease.eSignStatus === 'SIGNED_ELSEWHERE' &&
        lease.signedAt?.getTime() === signedOn?.getTime()
      )
        return;
      await takeBackCopies(tx, organizationId, leaseId, now);
      await tx.lease.updateMany({
        where,
        data: { eSignStatus: 'SIGNED_ELSEWHERE', signedAt: signedOn },
      });
      await recordLeaseEvents(tx, organizationId, leaseId, [
        {
          kind: 'NOTE',
          actorName,
          message: `Signed on paper${signedOn ? ` ${formatDate(signedOn)}` : ''}`,
        },
      ]);
    })
    .catch(overlapError);
}

/** It wasn't signed on paper after all, so it can be changed and sent again. Only one written here. */
export async function notSigned(
  organizationId: string,
  leaseId: string,
  actorName: string,
  { client = db }: Pick<Options, 'client'> = {},
): Promise<void> {
  await client.$transaction(async (tx) => {
    const lease = await lockedLease(tx, organizationId, leaseId);
    if (lease.eSignStatus !== 'SIGNED_ELSEWHERE' || !storedDraft(lease))
      throw new LeaseServiceError('This lease was not signed on paper.');
    await tx.lease.updateMany({
      where: { id: leaseId, organizationId },
      data: { eSignStatus: 'NOT_SENT', signedAt: null },
    });
    await recordLeaseEvents(tx, organizationId, leaseId, [
      { kind: 'NOTE', actorName, message: 'Not signed on paper' },
    ]);
  });
}

/** Takes back the copy that is out for signature. Who has signed it already has to sign the next one. */
export async function takeBack(
  organizationId: string,
  leaseId: string,
  actorName: string,
  { client = db, now = new Date() }: Options = {},
): Promise<void> {
  await client.$transaction(async (tx) => {
    const { agreements } = await lockedLease(tx, organizationId, leaseId);
    if (!agreements.length) throw new LeaseServiceError('This lease is not out for signature.');
    if (agreements.some(({ signedAt }) => signedAt)) throw new LeaseServiceError(EVERYONE);
    await takeBackCopies(tx, organizationId, leaseId, now);
    await tx.lease.updateMany({
      where: { id: leaseId, organizationId },
      data: { eSignStatus: 'NOT_SENT', signedAt: null },
    });
    await recordLeaseEvents(tx, organizationId, leaseId, [
      { kind: 'NOTE', actorName, message: 'Taken back before everyone signed' },
    ]);
  });
}

/** A lease that its papers can be added to. */
export type OpenLease = {
  id: string;
  tenants: { id: string; name: string }[];
  from: string;
  /** Its last day; null where it goes from month to month. */
  to: string | null;
  /** Everybody signed it here, or on paper: nothing but a copy is missing then. */
  signed: boolean;
  files: { id: string; name: string }[];
};

/** What the next lease of a home begins with: what the one that runs says. */
export type NextTerms = {
  /** Nobody once they have said that they leave. */
  tenants: { id: string; name: string }[];
  startDate: string;
  rent: string;
  rentDueDay: number;
  deposit: string;
  lateFee: string;
  graceDays: number;
  /** The last day that their rent is settled for: paid on it, or before it was charged here. */
  settledUntil: string | null;
};

export type HomePapers = {
  current: OpenLease | null;
  /** Those that start later, or are still being written. */
  next: OpenLease | null;
  draft: OpenLease | null;
  terms: NextTerms | null;
};

const shown = {
  id: true,
  unitId: true,
  status: true,
  term: true,
  startDate: true,
  endDate: true,
  moveOutDate: true,
  noticeGivenAt: true,
  eSignStatus: true,
  monthlyRent: true,
  rentDueDay: true,
  rentSteps: true,
  chargedFrom: true,
  deposit: true,
  lateFee: true,
  graceDays: true,
  tenants: {
    orderBy: [{ isPrimary: 'desc' }, { tenant: { name: 'asc' } }],
    select: { tenant: { select: { id: true, name: true } } },
  },
  documents: {
    where: { kind: 'LEASE' },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, name: true },
  },
} as const satisfies Prisma.LeaseSelect;
type Shown = Prisma.LeaseGetPayload<{ select: typeof shown }>;

function openLease(lease: Shown, now: Date): OpenLease {
  const { end, monthly } = spanOf(lease, now);
  return {
    id: lease.id,
    tenants: lease.tenants.map(({ tenant }) => tenant),
    from: dateInput(lease.startDate),
    to: monthly ? null : dateInput(end),
    signed: isSigned(lease.eSignStatus),
    files: lease.documents,
  };
}

/** The last day of rent that was paid or is on its way, or that was never to be charged. */
async function settledUntil(client: PrismaClient, organizationId: string, lease: Shown) {
  const where = { organizationId, leaseId: lease.id };
  const [charges, payments] = await Promise.all([
    client.charge.findMany({ where }),
    client.payment.findMany({ where }),
  ]);
  const { allocations } = computeBalance(
    charges.map(toLedgerCharge),
    onItsWay(payments.map(toLedgerPayment)),
  );
  const days = allocations.flatMap(({ charge, paidCents }) =>
    isLeaseRent(charge) && paidCents > 0
      ? [charge.coversThrough ?? rentMonthOn(baseTerms(lease), charge.dueDate).until]
      : [],
  );
  if (lease.chargedFrom) days.push(dayBefore(lease.chargedFrom));
  return days.length ? new Date(Math.max(...days.map(Number))) : null;
}

const plain = (cents: Cents) => String(cents / 100).replace(/\.(\d)$/, '.$10');

/** The leases of a home that a file can belong to, and what the next one begins with. */
export async function loadPapers(
  organizationId: string,
  unitId: string,
  { client = db, now = new Date() }: Options = {},
): Promise<HomePapers> {
  const leases = await client.lease.findMany({
    where: { organizationId, unitId, status: { in: ['DRAFT', 'ACTIVE'] } },
    orderBy: [{ startDate: 'asc' }, { updatedAt: 'desc' }, { id: 'asc' }],
    select: shown,
  });
  const active = leases.filter(({ status }) => status === 'ACTIVE');
  const newest = currentLease(active, now);
  const current = newest && hasStarted(newest, now) ? newest : null;
  const next = active.find((lease) => !hasStarted(lease, now)) ?? null;
  const [draft] = leases
    .filter(({ status }) => status === 'DRAFT')
    .toSorted((a, b) => b.startDate.getTime() - a.startDate.getTime());
  const open = (lease: Shown | null | undefined) => (lease ? openLease(lease, now) : null);
  if (!current) return { current: null, next: open(next), draft: open(draft), terms: null };
  const leaving = Boolean(current.noticeGivenAt || current.moveOutDate);
  const settled = await settledUntil(client, organizationId, current);
  const start = leaving ? freeAfter(current, now) : startAfter(current, now);
  const rent = baseTerms(current);
  return {
    current: open(current),
    next: open(next),
    draft: open(draft),
    terms: {
      tenants: leaving ? [] : current.tenants.map(({ tenant }) => tenant),
      startDate: dateInput(start),
      rent: plain(baseRentOn(rent, start)),
      rentDueDay: dueDayOn(rent, start),
      deposit: plain(toCents(current.deposit)),
      lateFee: plain(toCents(current.lateFee)),
      graceDays: current.graceDays,
      settledUntil: settled && dateInput(settled),
    },
  };
}
