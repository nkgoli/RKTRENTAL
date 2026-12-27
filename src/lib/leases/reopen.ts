import { Prisma, type PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { isOneDocument } from '@/lib/lease-create/lease-terms';
import { monthKey, rentKey } from '@/lib/ledger/core';
import { setupKey } from '@/lib/ledger/lease-setup';
import { lockLedger } from '@/lib/ledger/store';
import { recordLeaseEvents } from './events';
import { LeaseServiceError } from './service';

/**
 * Taking a lease that has started back to a draft, to change anything in it and send it again.
 * Only while nothing has come of it yet: no finished signatures, no money, nobody told.
 */

type Tx = Prisma.TransactionClient;

const facts = {
  status: true,
  eSignStatus: true,
  unitId: true,
  noticeGivenAt: true,
  rentSteps: true,
  termsSnapshot: true,
  draft: { select: { data: true } },
  charges: { select: { description: true } },
  agreements: { where: { signedAt: { not: null } }, select: { id: true }, take: 1 },
  _count: { select: { payments: true, reminderPreviews: true, autopayRuns: true } },
} satisfies Prisma.LeaseSelect;
type Facts = Prisma.LeaseGetPayload<{ select: typeof facts }>;

/** The charges that starting the lease again would add back. Earlier months of rent are not. */
const comesBack = (leaseId: string, description: string | null, now: Date) =>
  Boolean(description) &&
  ([
    setupKey('deposit', leaseId),
    setupKey('move-in-fee', leaseId),
    setupKey('pet-deposit', leaseId),
    rentKey(leaseId, monthKey(now)),
  ].includes(description!) ||
    description!.startsWith(`prorated:${leaseId}:`));

/** Why this lease has to stay as it is, or null. */
function kept(leaseId: string, lease: Facts, now: Date): string | null {
  if (lease.status !== 'ACTIVE') return 'Only an active lease can go back to a draft.';
  if (!lease.draft || !isOneDocument(lease)) return 'This lease was not written here.';
  if (lease.agreements.length) return 'Everyone has signed this lease.';
  if (lease.eSignStatus === 'SIGNED_ELSEWHERE') return 'This lease was signed on paper.';
  if (lease.noticeGivenAt) return 'Notice was given on this lease.';
  if (lease.rentSteps) return 'The rent of this lease changes with a later month.';
  if (
    lease._count.payments ||
    lease._count.reminderPreviews ||
    lease._count.autopayRuns ||
    lease.charges.some(({ description }) => !comesBack(leaseId, description, now))
  )
    return 'This lease has payment activity.';
  return null;
}

/** A renewal only starts while the lease it renews is active, so neither end of one can be moved. */
async function renewalProblem(
  client: PrismaClient | Tx,
  organizationId: string,
  leaseId: string,
  data: Prisma.JsonValue,
): Promise<string | null> {
  const renewed = await client.leaseDraft.count({
    where: {
      organizationId,
      leaseId: { not: leaseId },
      lease: { status: 'DRAFT' },
      data: { path: ['renewId'], equals: leaseId },
    },
  });
  if (renewed) return 'A renewal of this lease has been started.';
  const { renewId } = data as { renewId?: string | null };
  if (!renewId) return null;
  const source = await client.lease.count({
    where: { id: renewId, organizationId, status: 'ACTIVE' },
  });
  return source ? null : 'The lease it renews has ended.';
}

async function reason(
  client: PrismaClient | Tx,
  organizationId: string,
  leaseId: string,
  now: Date,
): Promise<string | null> {
  const lease = await client.lease.findFirst({
    where: { id: leaseId, organizationId },
    select: facts,
  });
  if (!lease) return 'Lease not found.';
  return (
    kept(leaseId, lease, now) ?? renewalProblem(client, organizationId, leaseId, lease.draft!.data)
  );
}

/** Whether a lease can go back to being written. */
export const canReopen = async (
  organizationId: string,
  leaseId: string,
  client: PrismaClient = db,
  now = new Date(),
): Promise<boolean> => !(await reason(client, organizationId, leaseId, now));

/**
 * Makes the lease a draft again with everything in it. What starting it did is undone: the version
 * out for signature stops counting, its unpaid charges go, and the home is free if no other lease
 * holds it.
 */
export async function reopenLease(
  organizationId: string,
  leaseId: string,
  actorName: string,
  client: PrismaClient = db,
  now = new Date(),
): Promise<void> {
  await client.$transaction(async (tx) => {
    const before = await tx.lease.findFirst({
      where: { id: leaseId, organizationId, status: 'ACTIVE' },
      select: { unitId: true },
    });
    if (!before) throw new LeaseServiceError('Only an active lease can go back to a draft.');
    // The home first and the ledger after it, as starting a lease does.
    await tx.$queryRaw`SELECT "id" FROM "Unit" WHERE "id" = ${before.unitId} AND "organizationId" = ${organizationId} FOR UPDATE`;
    await lockLedger(tx, organizationId, leaseId);
    await tx.$queryRaw`SELECT "id" FROM "Lease" WHERE "id" = ${leaseId} AND "organizationId" = ${organizationId} FOR UPDATE`;
    const problem = await reason(tx, organizationId, leaseId, now);
    if (problem) throw new LeaseServiceError(`${problem} It can’t go back to a draft.`);

    await tx.charge.deleteMany({ where: { organizationId, leaseId } });
    await tx.leaseAgreement.updateMany({
      where: { organizationId, leaseId, supersededAt: null },
      data: { supersededAt: now },
    });
    await tx.lease.update({
      where: { id: leaseId },
      data: {
        status: 'DRAFT',
        eSignStatus: 'NOT_SENT',
        signedAt: null,
        monthlyFrom: null,
        takenRent: Prisma.DbNull,
        comingRent: Prisma.DbNull,
      },
    });
    const others = await tx.lease.count({
      where: { organizationId, unitId: before.unitId, status: 'ACTIVE' },
    });
    if (!others)
      await tx.unit.updateMany({
        where: { id: before.unitId, organizationId },
        data: { status: 'VACANT' },
      });
    await recordLeaseEvents(tx, organizationId, leaseId, [
      { kind: 'NOTE', actorName, message: 'Back to a draft for changes' },
    ]);
  });
}
