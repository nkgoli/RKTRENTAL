import { Prisma, type PrismaClient } from '@prisma/client';
import { promoteApplication, type PromotionResult } from '@/lib/applications/promotion';
import type { AuthSession } from '@/lib/auth/session';
import { db } from '@/lib/db/client';
import { toCents } from '@/lib/ledger/core';
import { neverStarted } from '@/lib/leases/current';
import { approve, ScreeningError } from '@/lib/screening/review';
import { syncApplicationGroupStatus } from '@/lib/screening/groups';
import { OUT } from '@/lib/screening/policy';
import { shortOf } from './steps';
import type { Finding, Rules } from './types';

/** Choosing the next tenants of a home, and making them ready for its lease. */

type Actor = Pick<AuthSession, 'role' | 'organizationId' | 'subjectId'>;
type Options = { client?: PrismaClient; now?: Date };

const found = (value: unknown): Finding | null =>
  value === 'clear' || value === 'review' ? value : null;

/** What a screening report says, as far as the app keeps it. */
export function reportFacts(summary: Prisma.JsonValue | undefined) {
  const facts = (summary && typeof summary === 'object' ? summary : {}) as Prisma.JsonObject;
  return {
    credit: typeof facts.creditScore === 'number' ? facts.creditScore : null,
    background: found(facts.background),
    evictions: found(facts.eviction),
  };
}

const lastLease = {
  id: true,
  unitId: true,
  status: true,
  startDate: true,
  endDate: true,
  term: true,
  moveOutDate: true,
} satisfies Prisma.LeaseSelect;
type LastLease = Prisma.LeaseGetPayload<{ select: typeof lastLease }>;

/** The last lease that has begun on each of these homes. Whoever applied before that is history. */
export async function lastLeases(
  organizationId: string,
  unitIds: string[],
  now: Date,
  client: PrismaClient | Prisma.TransactionClient = db,
): Promise<Map<string, LastLease>> {
  const leases = await client.lease.findMany({
    where: {
      organizationId,
      unitId: { in: unitIds },
      status: { not: 'DRAFT' },
      startDate: { lte: now },
    },
    select: lastLease,
    orderBy: { startDate: 'asc' },
  });
  return new Map(
    leases.filter((lease) => !neverStarted(lease)).map((lease) => [lease.unitId, lease]),
  );
}

export async function rulesOf(
  organizationId: string,
  client: PrismaClient | Prisma.TransactionClient = db,
): Promise<Rules> {
  const { minIncomeTimes, minCreditScore } = await client.organization.findUniqueOrThrow({
    where: { id: organizationId },
    select: { minIncomeTimes: true, minCreditScore: true },
  });
  return { incomeTimes: minIncomeTimes && Number(minIncomeTimes), credit: minCreditScore };
}

/** What every applicant is measured by from now on. */
export async function saveRules(
  organizationId: string,
  { incomeTimes, credit }: Rules,
  client: PrismaClient = db,
): Promise<void> {
  if (incomeTimes !== null && !(incomeTimes >= 0.5 && incomeTimes <= 20))
    throw new ScreeningError('Enter a number from 0.5 to 20.', 'income');
  if (credit !== null && (!Number.isInteger(credit) || credit < 300 || credit > 850))
    throw new ScreeningError('Enter a score from 300 to 850.', 'credit');
  await client.organization.update({
    where: { id: organizationId },
    data: { minIncomeTimes: incomeTimes, minCreditScore: credit },
  });
}

/**
 * One change at a time for a home: the reason of each decision depends on who else is chosen. With
 * `unitId`, nothing about that home changes meanwhile either.
 */
export async function lockApplications(
  tx: Prisma.TransactionClient,
  organizationId: string,
  applicationId: string,
  unitId: string | null = null,
): Promise<void> {
  await tx.$queryRaw`
    SELECT "id" FROM "Application"
    WHERE "organizationId" = ${organizationId} AND ("id" = ${applicationId}
      OR "unitId" = ${unitId}
      OR "unitId" = (
        SELECT "unitId" FROM "Application"
        WHERE "id" = ${applicationId} AND "organizationId" = ${organizationId}))
    ORDER BY "id" FOR UPDATE`;
}

/** What a decision leaves on an application, taken off it again. */
export const UNDECIDED = {
  ...{ decisionReason: null, decidedAt: null, decidedBy: null },
  // As a tenant without a lease they stay in the contacts.
  ...{ promotedTenantId: null, promotedAt: null, promotedBy: null },
} as const;

/**
 * Chooses somebody for a home, or takes that back. Several can be chosen: they move in together, and
 * their incomes count together. Nobody is told, so it can be changed until there is a lease.
 */
export async function chooseApplicant(
  actor: Actor,
  applicationId: string,
  chosen: boolean,
  { client = db, now = new Date() }: Options = {},
): Promise<void> {
  const { organizationId } = actor;
  await client.$transaction(async (tx) => {
    await lockApplications(tx, organizationId, applicationId);
    const one = await tx.application.findFirst({
      where: { id: applicationId, organizationId },
      select: { status: true, unitId: true },
    });
    if (!one) throw new ScreeningError('Application not found.');
    if (chosen === (one.status === 'APPROVED')) return;
    if (chosen) {
      if (OUT.includes(one.status))
        throw new ScreeningError('This application has been decided already.');
      if (one.status !== 'REVIEW') throw new ScreeningError('They have no screening report yet.');
      await approve(actor, applicationId, { client: tx, now });
    } else {
      await tx.application.update({
        where: { id: applicationId },
        data: { status: 'REVIEW', ...UNDECIDED },
      });
      await syncApplicationGroupStatus(tx, applicationId);
    }
    await measureChosen(tx, organizationId, one.unitId, now);
  });
}

/** Holds those who are chosen for a home against the manager's rules once more. */
export async function measureChosen(
  tx: Prisma.TransactionClient,
  organizationId: string,
  unitId: string,
  now: Date,
): Promise<void> {
  const together = await chosenAt(organizationId, unitId, now, tx);
  if (!together.length) return;
  const incomes = together.flatMap(({ monthlyIncome }) => monthlyIncome ?? []);
  const incomeCents = incomes.length
    ? incomes.reduce((sum, income) => sum + toCents(income), 0)
    : null;
  const rules = await rulesOf(organizationId, tx);
  const { listedRent, marketRent } = await tx.unit.findFirstOrThrow({
    where: { id: unitId, organizationId },
    select: { listedRent: true, marketRent: true },
  });
  const askCents = toCents(listedRent ?? marketRent ?? 0);
  for (const { id, reports } of together) {
    const short = shortOf({ incomeCents, ...reportFacts(reports[0]?.summary) }, askCents, rules);
    await tx.application.update({
      where: { id },
      data: {
        // An exception is one who falls short of the manager's rules.
        decisionReason: Object.values(short).some(Boolean) ? 'criteria-exception' : 'criteria-met',
      },
    });
  }
}

/** Whoever is chosen for a home now, the first one first. */
async function chosenAt(
  organizationId: string,
  unitId: string,
  now: Date,
  client: PrismaClient | Prisma.TransactionClient,
) {
  const last = (await lastLeases(organizationId, [unitId], now, client)).get(unitId);
  return client.application.findMany({
    where: {
      organizationId,
      unitId,
      status: 'APPROVED',
      // Those before it live there now, or have moved out since.
      appliedAt: { gte: last?.startDate },
    },
    select: {
      id: true,
      applicantName: true,
      monthlyIncome: true,
      moveInDate: true,
      reports: { orderBy: { createdAt: 'desc' }, take: 1, select: { summary: true } },
    },
    orderBy: [{ decidedAt: 'asc' }, { id: 'asc' }],
  });
}

type Match = Extract<PromotionResult, { status: 'confirmation-required' }>['tenant'];
/** Somebody in the contacts has the same email address. Only the manager knows if it is them. */
export type SamePerson = { application: string; name: string; tenant: Match };

/** Makes tenants of those who were chosen for a home, and says where their lease is written. */
export async function leaseForChosen(
  actor: Actor,
  unitId: string,
  /** Which tenant somebody is, by their application, where that was asked. */
  known: Record<string, string>,
  { client = db, now = new Date() }: Options = {},
): Promise<{ href: string } | { ask: SamePerson }> {
  const chosen = await chosenAt(actor.organizationId, unitId, now, client);
  if (!chosen.length) throw new ScreeningError('Nobody is chosen any more.');
  const query = new URLSearchParams({ unit: unitId });
  for (const { id, applicantName: name } of chosen) {
    const result = await promoteApplication(
      actor,
      id,
      known[id] ? { existingTenantId: known[id] } : {},
      client,
    );
    if (result.status === 'confirmation-required')
      return { ask: { application: id, name, tenant: result.tenant } };
    query.append('tenant', result.tenantId);
  }
  const [from] = chosen
    .flatMap(({ moveInDate }) => moveInDate?.toISOString().slice(0, 10) ?? [])
    .sort();
  if (from) query.set('from', from);
  return { href: `/leases/new?${query}` };
}
