import type { MaintenanceStatus, Prisma } from '@prisma/client';

/** How far a repair is, and who does it. */
export type Standing = {
  status: MaintenanceStatus;
  vendorName: string | null;
  bookedFor: Date | null;
};
/** Where every repair begins. */
export const HEARD_OF: Standing = { status: 'NEW', vendorName: null, bookedFor: null };

export type RepairEvent = Pick<
  Prisma.MaintenanceEventCreateManyInput,
  'kind' | 'body' | 'fromStatus' | 'toStatus'
>;

/** What its activity tells of a step, in this order. */
export function whatHappened(before: Standing, after: Standing): RepairEvent[] {
  const events: RepairEvent[] = [];
  if (before.vendorName !== after.vendorName)
    events.push(
      after.vendorName
        ? { kind: 'VENDOR_ASSIGNED', body: after.vendorName }
        : { kind: 'VENDOR_REMOVED', body: before.vendorName },
    );
  if (after.bookedFor && after.bookedFor.getTime() !== before.bookedFor?.getTime())
    events.push({ kind: 'BOOKED', body: after.bookedFor.toISOString().slice(0, 10) });
  if (before.status !== after.status)
    events.push({ kind: 'STATUS_CHANGED', fromStatus: before.status, toStatus: after.status });
  return events;
}

/** Writes down what happened. One moment apart, so that it stays in this order. */
export async function keepEvents(
  tx: Prisma.TransactionClient,
  of: { organizationId: string; maintenanceRequestId: string; actorId: string },
  events: readonly RepairEvent[],
  now: Date,
): Promise<void> {
  await tx.maintenanceEvent.createMany({
    data: events.map((event, index) => ({
      ...of,
      ...event,
      createdAt: new Date(now.getTime() + index),
    })),
  });
}
