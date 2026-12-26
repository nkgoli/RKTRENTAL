import type { Prisma } from '@prisma/client';
import { db } from '@/lib/db/client';
import { syncApplicationGroupStatus } from './groups';
import type { Letter } from './letter';
import { OPEN } from './policy';

export type ApplicationDecision = 'APPROVED' | 'DECLINED';

export type DecisionAuditInput = {
  applicationId: string;
  organizationId: string;
  decision: ApplicationDecision;
  reason: string;
  actorId: string;
  /** What somebody who is declined is told. */
  letter?: Letter;
};

export type DecisionAuditEvent = DecisionAuditInput & {
  occurredAt: Date;
};

export interface DecisionAuditRecorder {
  recordDecision(input: DecisionAuditInput): Promise<void>;
}

export function createDecisionAuditRecorder(
  write: (event: DecisionAuditEvent) => void | Promise<void>,
  now: () => Date = () => new Date(),
): DecisionAuditRecorder {
  return {
    async recordDecision(input) {
      await write({ ...input, occurredAt: now() });
    },
  };
}

type Client = Pick<Prisma.TransactionClient, 'application' | 'applicationGroup'>;

/** Writes a decision down with who made it and when, on an application that is ready for one. */
export async function writeDecision(client: Client, event: DecisionAuditEvent) {
  const result = await client.application.updateMany({
    where: {
      id: event.applicationId,
      organizationId: event.organizationId,
      // Somebody can be declined before there is a report on them.
      status: event.decision === 'DECLINED' ? { in: OPEN } : 'REVIEW',
    },
    data: {
      status: event.decision,
      decisionReason: event.reason,
      decidedBy: event.actorId,
      decidedAt: event.occurredAt,
      declineLetter: event.letter,
    },
  });
  if (result.count !== 1) throw new Error('Application decision could not be recorded');
  await syncApplicationGroupStatus(client, event.applicationId);
}

export function recordDecision(
  input: DecisionAuditInput,
  client: Client = db,
  now = new Date(),
): Promise<void> {
  return createDecisionAuditRecorder(
    (event) => writeDecision(client, event),
    () => now,
  ).recordDecision(input);
}
