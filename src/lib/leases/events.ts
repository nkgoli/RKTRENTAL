import type { Area, LeaseEventKind, Prisma, PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { ensureRentCharges, homeLeases, lockLedger, rentSchedule } from '@/lib/ledger/store';
import { goesOn } from './current';
import { fitRent } from './rent';
import { LeaseServiceError } from './service';

type EventClient = Pick<PrismaClient, 'leaseEvent'> | Prisma.TransactionClient;

export type LeaseEventInput = {
  kind: LeaseEventKind;
  tenantId?: string | null;
  actorName?: string | null;
  message?: string | null;
  /** Whose news it is, where it isn't for everybody who works with leases. */
  area?: Area;
  createdAt?: Date;
};

/** Appends lease activity (including per-signer e-sign events); always scoped to the organization. */
export async function recordLeaseEvents(
  client: EventClient,
  organizationId: string,
  leaseId: string,
  events: LeaseEventInput[],
) {
  if (!events.length) return;
  await client.leaseEvent.createMany({
    data: events.map((event) => ({
      organizationId,
      leaseId,
      kind: event.kind,
      tenantId: event.tenantId ?? null,
      actorName: event.actorName ?? null,
      message: event.message ?? null,
      area: event.area ?? null,
      ...(event.createdAt ? { createdAt: event.createdAt } : {}),
    })),
  });
}

export const EVENT_LABEL: Record<LeaseEventKind, string> = {
  CREATED: 'Lease created',
  SENT: 'Sent for signature',
  SIGNED: 'Signed',
  DECLINED: 'Declined to sign',
  COMPLETED: 'Lease fully signed',
  RENEWED: 'Renewal created',
  NOTICE_GIVEN: 'Notice given',
  NOTE: 'Lease updated',
};

/** Older entries spell out ids and versions that nobody reads; the records they name have them. */
const INTERNAL = /^(Agreement v\d|Renews lease \S+$|Renewal \S+ created$)/;
export const eventNote = (message: string | null | undefined): string =>
  message && !INTERNAL.test(message) ? message : '';

/** One line of a lease's activity. */
export function eventText(event: {
  kind: LeaseEventKind;
  message: string | null;
  actorName: string | null;
  tenant?: { name: string } | null;
}): string {
  const note = eventNote(event.message);
  if (note && (event.kind === 'CREATED' || event.kind === 'NOTE')) return note;
  const who = event.tenant?.name ?? (event.kind === 'SIGNED' ? event.actorName : null);
  return [EVENT_LABEL[event.kind], who, note].filter(Boolean).join(' · ');
}

export type NoticeInput = { noticeGivenAt: Date; moveOutDate: Date | null };

/**
 * Records a tenant's notice to vacate (and the planned move-out date) on an active lease. One that goes
 * on from month to month ends with it, and its rent too.
 */
export async function recordNotice(
  organizationId: string,
  leaseId: string,
  input: NoticeInput,
  actorName: string,
  client: PrismaClient = db,
) {
  await client.$transaction(async (tx) => {
    await lockLedger(tx, organizationId, leaseId);
    const lease = await tx.lease.findFirst({
      where: { id: leaseId, organizationId },
      include: { unit: { select: { leases: homeLeases } } },
    });
    if (!lease) throw new LeaseServiceError('Lease not found.');
    if (lease.status !== 'ACTIVE')
      throw new LeaseServiceError('Notice can only be recorded on an active lease.');
    if (input.moveOutDate && input.moveOutDate < input.noticeGivenAt)
      throw new LeaseServiceError(
        'The move-out date cannot be before the notice date.',
        'moveOutDate',
      );
    const { noticeGivenAt, moveOutDate } = input;
    if (goesOn(lease)) await fitRent(tx, organizationId, { ...rentSchedule(lease), moveOutDate });
    await tx.lease.updateMany({
      where: { id: leaseId, organizationId },
      data: { noticeGivenAt, moveOutDate },
    });
    await recordLeaseEvents(tx, organizationId, leaseId, [
      {
        kind: 'NOTICE_GIVEN',
        actorName,
        message: input.moveOutDate
          ? `Planned move-out ${input.moveOutDate.toISOString().slice(0, 10)}`
          : 'No move-out date set',
      },
    ]);
  });
}

/** Nobody is leaving after all: the lease goes on as if no notice had been given. */
export async function removeNotice(
  organizationId: string,
  leaseId: string,
  actorName: string,
  { client = db, now = new Date() }: { client?: PrismaClient; now?: Date } = {},
): Promise<void> {
  await client.$transaction(async (tx) => {
    await lockLedger(tx, organizationId, leaseId);
    const lease = await tx.lease.findFirst({
      where: { id: leaseId, organizationId },
      include: { unit: { select: { leases: homeLeases } } },
    });
    if (!lease) throw new LeaseServiceError('Lease not found.');
    if (lease.status !== 'ACTIVE' || !(lease.noticeGivenAt || lease.moveOutDate))
      throw new LeaseServiceError('This has changed. Reload the page.');
    if (goesOn(lease))
      await fitRent(tx, organizationId, { ...rentSchedule(lease), moveOutDate: null }, { now });
    await tx.lease.updateMany({
      where: { id: leaseId, organizationId },
      data: { noticeGivenAt: null, moveOutDate: null },
    });
    await recordLeaseEvents(tx, organizationId, leaseId, [
      { kind: 'NOTE', actorName, message: 'Notice removed' },
    ]);
  });
  await ensureRentCharges(organizationId, now, client);
}
