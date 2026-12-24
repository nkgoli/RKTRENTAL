import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import { currentScreeningConsent } from '@/lib/applications/pipeline';
import { db } from '@/lib/db/client';
import { screeningProvider } from '@/lib/providers';
import { isSandboxEnabled } from '@/lib/providers/sandbox';
import { recordDecision, type ApplicationDecision } from './decision-audit';
import { syncApplicationGroupStatus } from './groups';
import {
  applicationStatusForReport,
  hasCurrentConsent,
  OUTSIDE,
  OUTSIDE_LABEL,
  requireApplicationTransition,
  requireCurrentConsent,
  type ConsentRecord,
} from './policy';

/** From an application to a decision on it: its screening report, and who may be approved. */

type Tx = Prisma.TransactionClient;
type Client = PrismaClient | Tx;
type Connection = { provider: string; status: string };
type Consent = ConsentRecord & { provider: string };

/** What a manager reads when it doesn't work. */
export class ScreeningError extends Error {
  constructor(
    message: string,
    public readonly field?: 'income' | 'credit' | 'agreed',
  ) {
    super(message);
  }
}

export const connectionsOf = (organizationId: string, client: Client = db) =>
  client.providerConnection.findMany({
    where: { organizationId, kind: 'SCREENING' },
    orderBy: { updatedAt: 'desc' },
  });

const isConnected = (provider: string, connections: readonly Connection[]) =>
  connections.some(
    (connection) =>
      connection.provider === provider &&
      (process.env.NODE_ENV !== 'production' || connection.status === 'CONNECTED'),
  );

/** The consent a report can be ordered with: for a connected provider, or for the sandbox. */
const consentToOrder = <C extends Consent>(
  consents: readonly C[],
  connections: readonly Connection[],
  now = new Date(),
): C | undefined =>
  consents.find(
    (item) => hasCurrentConsent(item, now) && isConnected(item.provider, connections),
  ) ?? consents.find((item) => item.provider === 'mock' && hasCurrentConsent(item, now));

/** Whether the app can order a report on them. */
export function canOrderReport(
  consents: readonly Consent[],
  connections: readonly Connection[],
  now = new Date(),
): boolean {
  const consent = consentToOrder(consents, connections, now);
  return Boolean(
    consent &&
    // No provider but the sandbox's is wired in yet.
    isSandboxEnabled() &&
    (process.env.NODE_ENV !== 'production' || isConnected(consent.provider, connections)),
  );
}

/** Orders a report from the screening provider that the applicant has agreed to. */
export async function orderReport(
  organizationId: string,
  applicationId: string,
  client: PrismaClient = db,
): Promise<void> {
  const application = await client.application.findFirst({
    where: { id: applicationId, organizationId },
    include: { consents: true },
  });
  if (!application) throw new Error('Application not found');
  requireApplicationTransition(application.status, 'SCREENING');
  const connections = await connectionsOf(organizationId, client);
  const consent = consentToOrder(application.consents, connections);
  requireCurrentConsent(consent);
  if (process.env.NODE_ENV === 'production' && !isConnected(consent.provider, connections))
    throw new Error('Screening provider is not connected');

  const provider = await screeningProvider(organizationId);
  const requested = await provider.request({
    applicationId,
    applicantName: application.applicantName,
    applicantEmail: application.applicantEmail,
    consent: {
      consentedAt: consent.consentedAt,
      version: consent.consentVersion,
      revokedAt: consent.revokedAt,
    },
  });
  let reportStatus = requested.status;
  let summary: Prisma.InputJsonObject = {};
  if (requested.status === 'complete') {
    const report = await provider.report(requested.id);
    reportStatus = report.status;
    summary = {
      ...(report.creditScore === undefined ? {} : { creditScore: report.creditScore }),
      ...(report.background ? { background: report.background } : {}),
      ...(report.eviction ? { eviction: report.eviction } : {}),
    };
  }

  const nextStatus = applicationStatusForReport(application.status, reportStatus);
  if (nextStatus !== 'SCREENING') requireApplicationTransition('SCREENING', nextStatus);
  const report = {
    applicationId,
    organizationId,
    status: reportStatus,
    summary,
    completedAt: reportStatus === 'complete' || reportStatus === 'failed' ? new Date() : null,
  };
  const key = { provider: consent.provider, providerReference: requested.id };
  await client.$transaction([
    client.screeningReport.upsert({
      where: { provider_providerReference: key },
      update: report,
      create: { ...report, ...key },
    }),
    client.application.update({ where: { id: applicationId }, data: { status: nextStatus } }),
  ]);
  await syncApplicationGroupStatus(client, applicationId);
}

type Found = 'clear' | 'review' | null;
export type OutsideReport = {
  /** A month, as "5200.00"; null when nobody has said. */
  income: string | null;
  credit: number | null;
  background: Found;
  evictions: Found;
  /** The applicant has agreed to be screened. */
  agreed: boolean;
};

/** Writes down a report the manager got outside the app. After that the applicant can be decided on. */
export async function recordReport(
  actor: { organizationId: string; subjectId: string },
  applicationId: string,
  { income, credit, background, evictions, agreed }: OutsideReport,
  { client = db, now = new Date() }: { client?: PrismaClient; now?: Date } = {},
): Promise<void> {
  const { organizationId } = actor;
  if (credit !== null && (!Number.isInteger(credit) || credit < 300 || credit > 850))
    throw new ScreeningError('Enter a score from 300 to 850.', 'credit');
  if (credit === null && !background && !evictions)
    throw new ScreeningError('Enter what the report says.');
  await client.$transaction(async (tx) => {
    await tx.$queryRaw`
      SELECT "id" FROM "Application"
      WHERE "id" = ${applicationId} AND "organizationId" = ${organizationId} FOR UPDATE`;
    const application = await tx.application.findFirst({
      where: { id: applicationId, organizationId },
      select: { status: true, consents: true },
    });
    if (!application) throw new ScreeningError('Application not found.');
    const { status, consents } = application;
    if (status === 'APPROVED' || status === 'DECLINED')
      throw new ScreeningError('This application has been decided already.');
    const providers = (await connectionsOf(organizationId, tx)).map(({ provider }) => provider);
    if (!currentScreeningConsent(consents, providers, now)) {
      if (!agreed) throw new ScreeningError('They have to agree to it first.', 'agreed');
      const consent = { consentedAt: now, consentVersion: OUTSIDE_LABEL, revokedAt: null };
      await tx.screeningConsent.upsert({
        where: { applicationId_provider: { applicationId, provider: OUTSIDE } },
        update: consent,
        create: { ...consent, organizationId, applicationId, provider: OUTSIDE },
      });
    }
    await tx.screeningReport.create({
      data: {
        organizationId,
        applicationId,
        provider: OUTSIDE,
        providerReference: randomUUID(),
        status: 'complete',
        summary: {
          ...(credit !== null && { creditScore: credit }),
          ...(background && { background }),
          ...(evictions && { eviction: evictions }),
        },
        recordedById: actor.subjectId,
        completedAt: now,
        createdAt: now,
      },
    });
    requireApplicationTransition(status, 'SCREENING');
    requireApplicationTransition('SCREENING', 'REVIEW');
    await tx.application.update({
      where: { id: applicationId },
      data: { status: 'REVIEW', monthlyIncome: income },
    });
    await syncApplicationGroupStatus(tx, applicationId);
  });
}

/** Why somebody is approved, or not. An exception is one who falls short of the manager's rules. */
export const APPROVAL_REASONS = ['criteria-met', 'criteria-exception'];
export const DECLINE_REASONS = [
  'credit-below-criteria',
  'background-review',
  'eviction-review',
  'application-incomplete',
];

/** Approves or declines somebody whose screening is complete and who has agreed to it. */
export async function decideOn(
  actor: { organizationId: string; subjectId: string },
  applicationId: string,
  decision: ApplicationDecision,
  reason: string,
  { client = db, now = new Date() }: { client?: Client; now?: Date } = {},
): Promise<void> {
  const { organizationId } = actor;
  if (!(decision === 'APPROVED' ? APPROVAL_REASONS : DECLINE_REASONS).includes(reason))
    throw new Error('Choose a reason that matches the application decision');
  const application = await client.application.findFirst({
    where: { id: applicationId, organizationId },
    include: { consents: true, reports: { orderBy: { createdAt: 'desc' }, take: 1 } },
  });
  if (!application) throw new Error('Application not found');
  const providers = (await connectionsOf(organizationId, client)).map(({ provider }) => provider);
  requireCurrentConsent(currentScreeningConsent(application.consents, providers, now), now);
  if (application.status !== 'REVIEW' || application.reports[0]?.status !== 'complete')
    throw new Error('A completed screening report is required before a decision');
  requireApplicationTransition(application.status, decision);
  await recordDecision(
    { applicationId, organizationId, actorId: actor.subjectId, decision, reason },
    client,
    now,
  );
}
