import { Prisma, type PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { collided, untilClear } from '@/lib/db/collided';
import { agreementText } from '@/lib/leases/core';
import { may } from '@/lib/auth/areas';
import type { AuthSession } from '@/lib/auth/session';
import {
  reminderAbout,
  reminderContent,
  reminderReviewInput,
  applyReminderReview,
  restoreReminderReview,
  type Channel,
  type ReminderReview,
} from './reminder-content';
import { A_DAY, heldBackBy } from './reminder-pace';
import {
  boundedSend,
  ReminderError,
  reminderTransport,
  type ReminderTransport,
  type TransportResult,
} from './reminder-transport';

export type ReminderActor = Pick<AuthSession, 'subjectId' | 'organizationId' | 'role' | 'areas'>;
type Tx = Prisma.TransactionClient;
type TransportFactory = (
  organizationId: string,
  channel: Channel,
  client: PrismaClient,
) => Promise<ReminderTransport>;

/** A sender that hasn't said anything for this long is gone: every send is given up sooner. */
const GONE_MS = 60_000;

const taken = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

const transaction = <T>(client: PrismaClient, work: (tx: Tx) => Promise<T>): Promise<T> =>
  untilClear(() => client.$transaction(work, { isolationLevel: 'Serializable', timeout: 10_000 }), {
    again: (error) => taken(error) || collided(error),
  });

/** Whether they look after the rent at this moment, whatever their session says. */
async function keepsBooks({ subjectId, organizationId }: ReminderActor, client: Tx) {
  const user = await client.user.findFirst({
    where: { id: subjectId, organizationId },
    select: { role: true, areas: true },
  });
  return may(user, 'MONEY');
}

async function authorize(actor: ReminderActor, client: PrismaClient) {
  if (!may(actor, 'MONEY') || !(await keepsBooks(actor, client)))
    throw new ReminderError('MANAGER_REQUIRED', 403);
}

const findLease = (tx: Tx, organizationId: string, id: string) =>
  tx.lease.findFirst({
    where: { id, organizationId, status: { not: 'DRAFT' } },
    omit: agreementText,
    include: {
      ...reminderAbout,
      charges: { orderBy: { id: 'asc' } },
      payments: { orderBy: { id: 'asc' } },
    },
  });

async function loadLease(tx: Tx, organizationId: string, leaseId: string) {
  const lease = await findLease(tx, organizationId, leaseId);
  if (!lease) throw new ReminderError('LEASE_NOT_FOUND', 404);
  return lease;
}

/** Never returns secrets or raw provider errors. Rendered content is an immutable audit snapshot. */
export class PaymentReminders {
  constructor(
    private readonly client: PrismaClient = db,
    private readonly factory: TransportFactory = reminderTransport,
    private readonly clock = () => new Date(),
  ) {}

  async preview(actor: ReminderActor, leaseId: string, channel: Channel, review?: ReminderReview) {
    await authorize(actor, this.client);
    const input = review === undefined ? undefined : reminderReviewInput.safeParse(review);
    if (input && !input.success) throw new ReminderError('INVALID_REQUEST', 400);
    const previewTransport = input?.success
      ? (await this.factory(actor.organizationId, channel, this.client)).name
      : undefined;
    return transaction(this.client, async (tx) => {
      const now = this.clock();
      const lease = await loadLease(tx, actor.organizationId, leaseId);
      const base = reminderContent(lease, channel, now);
      if (base.snapshot.amountCents <= 0) throw new ReminderError('NOT_OVERDUE', 422);
      if (!base.snapshot.recipients.length) throw new ReminderError('NO_ELIGIBLE_RECIPIENTS', 422);
      const content = input?.success
        ? applyReminderReview(base, input.data, previewTransport!)
        : base;
      if (!content) throw new ReminderError('RECIPIENT_NOT_ELIGIBLE', 422);
      const { snapshot, fingerprint } = content;
      return tx.paymentReminderPreview.create({
        data: {
          organizationId: actor.organizationId,
          managerId: actor.subjectId,
          leaseId,
          propertyId: lease.unit.propertyId,
          unitId: lease.unitId,
          channel,
          fingerprint,
          snapshot,
          createdAt: now,
          expiresAt: new Date(now.getTime() + 10 * 60_000),
        },
      });
    });
  }

  /** `again`: also to somebody who got one a few hours ago, or may have. */
  async dispatch(actor: ReminderActor, previewId: string, key: string, again = false) {
    await authorize(actor, this.client);
    if (!/^[A-Za-z0-9_-]{16,100}$/.test(key))
      throw new ReminderError('INVALID_IDEMPOTENCY_KEY', 400);
    const preview = await this.client.paymentReminderPreview.findFirst({
      where: { id: previewId, organizationId: actor.organizationId, managerId: actor.subjectId },
    });
    if (!preview) throw new ReminderError('PREVIEW_NOT_FOUND', 404);
    // An already reserved operation is returned even if configuration/ledger state later changes.
    if (preview.dispatchedAt) {
      if (preview.idempotencyKey !== key) throw new ReminderError('PREVIEW_ALREADY_DISPATCHED');
      const ready = await this.client.paymentReminderAttempt.count({
        where: { previewId, organizationId: actor.organizationId, status: 'READY' },
      });
      if (!ready) return this.operation(actor.organizationId, preview.id);
    }
    const transport = await this.factory(actor.organizationId, preview.channel, this.client);
    const about = {
      organizationId: actor.organizationId,
      leaseId: preview.leaseId,
      channel: preview.channel,
    };
    if (!preview.dispatchedAt) await this.settle(about);
    const operation = preview.dispatchedAt
      ? preview
      : await transaction(this.client, async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`reminder:${actor.organizationId}:${preview.leaseId}:${preview.channel}`}))`;
          const priorKey = await tx.paymentReminderPreview.findUnique({
            where: {
              organizationId_idempotencyKey: {
                organizationId: actor.organizationId,
                idempotencyKey: key,
              },
            },
          });
          if (priorKey) {
            if (priorKey.id !== preview.id) throw new ReminderError('IDEMPOTENCY_KEY_REUSED');
            return priorKey;
          }
          const current = await tx.paymentReminderPreview.findUniqueOrThrow({
            where: { id: preview.id },
          });
          if (current.dispatchedAt) throw new ReminderError('PREVIEW_ALREADY_DISPATCHED');
          const now = this.clock();
          const lease = await loadLease(tx, actor.organizationId, preview.leaseId);
          const fresh = reminderContent(lease, preview.channel, now);
          const reviewed = restoreReminderReview(fresh, current.snapshot);
          if (
            current.expiresAt <= now ||
            !reviewed ||
            reviewed.fingerprint !== current.fingerprint ||
            ('transport' in reviewed.snapshot && reviewed.snapshot.transport !== transport.name)
          )
            throw new ReminderError('STALE_PREVIEW');
          // Nothing is reserved yet, so the same preview can be sent once the answer is "again".
          const held = heldBackBy(
            await tx.paymentReminderPreview.findMany({
              where: { ...about, dispatchedAt: { gt: new Date(now.getTime() - A_DAY) } },
              select: {
                dispatchedAt: true,
                attempts: { select: { recipient: true, status: true } },
              },
            }),
            reviewed.snapshot.recipients.map(({ recipient }) => recipient),
            { now, again },
          );
          if (held) throw new ReminderError(held, held === 'REMINDER_LIMIT' ? 429 : 409);
          return tx.paymentReminderPreview.update({
            where: { id: preview.id },
            data: {
              dispatchedAt: now,
              idempotencyKey: key,
              attempts: {
                create: reviewed.snapshot.recipients.map((r) => ({
                  ...r,
                  provider: transport.name,
                })),
              },
            },
          });
        });
    const attempts = await this.client.paymentReminderAttempt.findMany({
      where: { previewId: operation.id, organizationId: actor.organizationId },
    });
    const { email: replyTo, organization } = await this.client.user.findFirstOrThrow({
      where: { id: actor.subjectId, organizationId: actor.organizationId },
      select: { email: true, organization: { select: { name: true } } },
    });
    for (const attempt of attempts) {
      // CAS + durable SENDING before I/O gives one sender, including concurrent requests/processes.
      const claimed = await transaction(this.client, async (tx) => {
        const now = this.clock();
        const lease = await findLease(tx, actor.organizationId, preview.leaseId);
        const allowed = await keepsBooks(actor, tx);
        const reviewed = lease
          ? restoreReminderReview(reminderContent(lease, preview.channel, now), operation.snapshot)
          : null;
        const matchesAttempt = reviewed?.snapshot.recipients.some(
          (r) =>
            r.tenantId === attempt.tenantId &&
            r.recipient === attempt.recipient &&
            r.subject === attempt.subject &&
            r.body === attempt.body,
        );
        const stale =
          attempt.provider !== transport.name ||
          !lease ||
          !allowed ||
          preview.expiresAt <= now ||
          !reviewed ||
          reviewed.fingerprint !== operation.fingerprint ||
          !matchesAttempt;
        const result = await tx.paymentReminderAttempt.updateMany({
          where: { id: attempt.id, status: 'READY' },
          data: {
            status: stale ? 'CANCELLED' : 'SENDING',
            startedAt: now,
            errorCode: stale ? 'STALE_PREVIEW_OR_TRANSPORT' : null,
          },
        });
        return result.count === 1 && !stale;
      });
      if (!claimed) continue;
      const result = await boundedSend(transport, {
        ...attempt,
        senderName: organization.name,
        replyTo,
      });
      await this.applyResult(attempt.id, result);
      if (result.errorCode === 'SMS_OPTED_OUT')
        await this.client.tenant.updateMany({
          where: { id: attempt.tenantId, organizationId: actor.organizationId },
          data: { smsRemindersEnabled: false },
        });
    }
    return this.operation(actor.organizationId, operation.id);
  }

  /**
   * What was cut off halfway never goes out by itself. One that was on its way may have arrived, and
   * those that would have been next were not sent.
   */
  private async settle(preview: Prisma.PaymentReminderPreviewWhereInput) {
    const gone = new Date(this.clock().getTime() - GONE_MS);
    await this.client.paymentReminderAttempt.updateMany({
      where: { preview, status: 'SENDING', startedAt: { lt: gone } },
      data: { status: 'UNCERTAIN', errorCode: 'INTERRUPTED_ATTEMPT' },
    });
    await this.client.paymentReminderAttempt.updateMany({
      where: {
        status: 'READY',
        preview: {
          ...preview,
          dispatchedAt: { lt: gone },
          attempts: { none: { startedAt: { gte: gone } } },
        },
      },
      data: { status: 'CANCELLED', errorCode: 'INTERRUPTED_ATTEMPT' },
    });
  }

  private async operation(organizationId: string, id: string) {
    await this.settle({ id, organizationId });
    return this.client.paymentReminderPreview.findFirstOrThrow({
      where: { id, organizationId },
      include: { attempts: { orderBy: { createdAt: 'asc' } } },
    });
  }

  async history(actor: ReminderActor, leaseId: string) {
    await authorize(actor, this.client);
    await loadLease(this.client, actor.organizationId, leaseId);
    const theirs = { organizationId: actor.organizationId, leaseId };
    await this.settle(theirs);
    return this.client.paymentReminderPreview.findMany({
      where: { ...theirs, dispatchedAt: { not: null } },
      include: { attempts: { orderBy: { createdAt: 'asc' } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 100,
    });
  }

  async reconcile(actor: ReminderActor, attemptId: string) {
    await authorize(actor, this.client);
    const attempt = await this.client.paymentReminderAttempt.findFirst({
      where: { id: attemptId, organizationId: actor.organizationId },
      include: { preview: true },
    });
    if (!attempt) throw new ReminderError('ATTEMPT_NOT_FOUND', 404);
    if (['DELIVERED', 'FAILED', 'CANCELLED', 'MOCK_RECORDED'].includes(attempt.status))
      return attempt;
    const transport = await this.factory(
      actor.organizationId,
      attempt.preview.channel,
      this.client,
    );
    if (transport.name !== attempt.provider || !attempt.providerId || !transport.reconcile)
      throw new ReminderError('MANUAL_RECONCILIATION_REQUIRED');
    try {
      await this.applyResult(attempt.id, await transport.reconcile(attempt.providerId));
    } catch {
      throw new ReminderError('RECONCILIATION_UNAVAILABLE', 503);
    }
    return this.client.paymentReminderAttempt.findUniqueOrThrow({ where: { id: attempt.id } });
  }

  async applyResult(id: string, result: TransportResult) {
    const now = this.clock();
    // Terminal observations cannot be overwritten by late responses or out-of-order callbacks.
    await this.client.paymentReminderAttempt.updateMany({
      where: {
        id,
        status: {
          in: result.status === 'UNCERTAIN' ? ['SENDING'] : ['SENDING', 'UNCERTAIN', 'ACCEPTED'],
        },
      },
      data: {
        status: result.status,
        providerId: result.providerId,
        errorCode: result.errorCode ?? null,
        ...(['ACCEPTED', 'DELIVERED'].includes(result.status) ? { acceptedAt: now } : {}),
        ...(result.status === 'DELIVERED' ? { deliveredAt: now } : {}),
      },
    });
  }
}
