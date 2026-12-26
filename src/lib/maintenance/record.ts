import type { Prisma } from '@prisma/client';
import { may } from '@/lib/auth/areas';
import type { AuthSession } from '@/lib/auth/session';
import { db } from '@/lib/db/client';
import { centsToDecimal } from '@/lib/ledger/core';
import { reportedAt } from './reported';
import type { RepairField, RepairInput } from './stages';

export class RepairInputError extends Error {
  constructor(
    message: string,
    readonly field?: RepairField,
  ) {
    super(message);
    this.name = 'RepairInputError';
  }
}

/** The vendor of that name, added if there is none. */
async function vendorNamed(tx: Prisma.TransactionClient, organizationId: string, name: string) {
  return (
    (await tx.vendor.findFirst({
      where: { organizationId, name: { equals: name, mode: 'insensitive' } },
    })) ?? tx.vendor.create({ data: { organizationId, name } })
  );
}

/** Today is now; another day is that day everywhere in the country. */
function momentOf(day: Date | null, now: Date): Date {
  const at = day ? reportedAt(day.toISOString().slice(0, 10), now) : now;
  if (typeof at === 'string') throw new RepairInputError(at, 'day');
  return at;
}

/**
 * Adds a repair to a home, or takes one further. One commit for the repair, its history and what it
 * cost. Returns its id, and whether it stands differently now.
 */
export async function recordRepair(
  session: AuthSession,
  target: { unitId: string } | { requestId: string },
  input: RepairInput,
  { now = new Date(), client = db } = {},
): Promise<{ requestId: string; changed: boolean }> {
  if (!may(session, 'REPAIRS')) throw new RepairInputError('Manager access required');
  const { organizationId } = session;
  const { title, stage, day, costCents } = input;
  return client.$transaction(async (tx) => {
    const known =
      'requestId' in target
        ? await tx.maintenanceRequest.findFirst({ where: { id: target.requestId, organizationId } })
        : null;
    if ('requestId' in target && !known) throw new RepairInputError('This repair was removed.');
    if (known && ['DONE', 'CANCELLED'].includes(known.status))
      throw new RepairInputError('This repair is closed. Open its details to change it.');
    const unitId = known?.unitId ?? ('unitId' in target ? target.unitId : '');
    const unit = await tx.unit.findFirst({
      where: {
        id: unitId,
        organizationId,
        ...(known ? {} : { status: { not: 'ARCHIVED' }, property: { archivedAt: null } }),
      },
      select: { propertyId: true, number: true, isImplicit: true },
    });
    if (!unit) throw new RepairInputError('This home was removed.');
    if (!known && input.tenantId) {
      const lives = await tx.leaseTenant.findFirst({
        where: { tenantId: input.tenantId, organizationId, lease: { unitId, status: 'ACTIVE' } },
        select: { tenantId: true },
      });
      if (!lives) throw new RepairInputError('Choose a tenant who lives here.', 'tenantId');
    }
    const vendor = input.vendor ? await vendorNamed(tx, organizationId, input.vendor) : null;
    const status = (
      {
        URGENT: 'NEW',
        TODO: 'NEW',
        BOOKED: known?.status === 'IN_PROGRESS' ? 'IN_PROGRESS' : 'ASSIGNED',
        DONE: 'DONE',
      } as const
    )[stage];
    // Being urgent is a stage here, but booking somebody does not make a repair less urgent.
    const priority =
      stage === 'URGENT'
        ? 'URGENT'
        : stage === 'TODO' && known?.priority === 'URGENT'
          ? 'NORMAL'
          : (known?.priority ?? 'NORMAL');
    const data = {
      title,
      priority,
      status,
      ...(vendor ? { vendorId: vendor.id, vendorName: vendor.name } : {}),
      bookedFor: stage === 'BOOKED' ? day : stage === 'DONE' ? known?.bookedFor : null,
      completedAt: stage === 'DONE' ? momentOf(day, now) : null,
    } as const;
    const request = known
      ? await tx.maintenanceRequest.update({ where: { id: known.id }, data })
      : await tx.maintenanceRequest.create({
          data: {
            ...data,
            organizationId,
            propertyId: unit.propertyId,
            unitId,
            tenantId: input.tenantId,
            // A visit lies ahead; it was heard of today.
            createdAt: stage === 'BOOKED' ? now : momentOf(day, now),
          },
        });
    const event = {
      organizationId,
      maintenanceRequestId: request.id,
      actorId: session.subjectId,
    };
    // One moment apart, so that they stay in this order.
    let moment = now.getTime();
    const next = () => new Date(moment++);
    if (!known)
      await tx.maintenanceEvent.create({
        data: { ...event, kind: 'CREATED', createdAt: next() },
      });
    if (vendor && vendor.id !== known?.vendorId)
      await tx.maintenanceEvent.create({
        data: { ...event, kind: 'VENDOR_ASSIGNED', body: vendor.name, createdAt: next() },
      });
    const before = known?.status ?? 'NEW';
    if (status !== before)
      await tx.maintenanceEvent.create({
        data: {
          ...event,
          kind: 'STATUS_CHANGED',
          fromStatus: before,
          toStatus: status,
          createdAt: next(),
        },
      });
    if (costCents)
      await tx.expense.create({
        data: {
          organizationId,
          propertyId: unit.propertyId,
          category: 'REPAIRS',
          amount: centsToDecimal(costCents),
          occurredOn: day ?? now,
          description: unit.isImplicit ? title : `${title} · ${unit.number}`,
          vendor: vendor?.name ?? known?.vendorName,
        },
      });
    return { requestId: request.id, changed: status !== before };
  });
}
