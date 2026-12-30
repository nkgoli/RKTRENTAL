import type { Prisma } from '@prisma/client';
import { may } from '@/lib/auth/areas';
import type { AuthSession } from '@/lib/auth/session';
import { db } from '@/lib/db/client';
import { centsToDecimal } from '@/lib/ledger/core';
import { HEARD_OF, keepEvents, whatHappened } from './history';
import { findPlace, livesAt } from './places';
import { reportedAt } from './reported';
import type { RepairField, RepairInput } from './stages';
import { doneBy, vendorOf } from './vendors';
import type { Where } from './where';

export class RepairInputError extends Error {
  constructor(
    message: string,
    readonly field?: RepairField,
  ) {
    super(message);
    this.name = 'RepairInputError';
  }
}

/** Today is now; another day is that day everywhere in the country. */
function momentOf(day: Date | null, now: Date): Date {
  const at = day ? reportedAt(day.toISOString().slice(0, 10), now) : now;
  if (typeof at === 'string') throw new RepairInputError(at, 'day');
  return at;
}

/** A repair that isn't over yet. */
async function openRepair(tx: Prisma.TransactionClient, organizationId: string, id: string) {
  const known = await tx.maintenanceRequest.findFirst({
    where: { id, organizationId },
    include: {
      unit: { select: { number: true, isImplicit: true } },
      vendor: { select: { name: true } },
    },
  });
  if (!known) throw new RepairInputError('This repair was removed.');
  if (['DONE', 'CANCELLED'].includes(known.status))
    throw new RepairInputError('This repair is closed. Open its details to change it.');
  return known;
}

/** Where a new one is: the home, or the building, that whoever told of it lives in. */
async function placeFor(
  tx: Prisma.TransactionClient,
  organizationId: string,
  at: Where,
  tenantId: string | null,
) {
  const place = await findPlace(tx, organizationId, at);
  if (!place)
    throw new RepairInputError(`This ${'unitId' in at ? 'home' : 'building'} was removed.`);
  if (tenantId && !(await livesAt(tx, organizationId, at, tenantId)))
    throw new RepairInputError('Choose a tenant who lives here.', 'tenantId');
  return { ...place, tenantId };
}

/**
 * Adds a repair to a home or to a building, or takes one further. One commit for the repair, its
 * history and what it cost. Returns its id, and whether it stands differently now.
 */
export async function recordRepair(
  session: AuthSession,
  target: Where | { requestId: string },
  input: RepairInput,
  { now = new Date(), client = db } = {},
): Promise<{ requestId: string; changed: boolean }> {
  if (!may(session, 'REPAIRS')) throw new RepairInputError('Manager access required');
  const { organizationId } = session;
  const { title, stage, day, costCents } = input;
  return client.$transaction(async (tx) => {
    const known =
      'requestId' in target ? await openRepair(tx, organizationId, target.requestId) : null;
    const at =
      'requestId' in target ? known! : await placeFor(tx, organizationId, target, input.tenantId);
    const by = await doneBy(
      tx,
      known ?? { organizationId, vendorId: null, vendorName: null, vendor: null },
      input.vendor,
    );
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
    const bookedFor =
      stage === 'BOOKED' ? day : stage === 'DONE' ? (known?.bookedFor ?? null) : null;
    const data = {
      ...{ title, priority, status, bookedFor, ...by },
      completedAt: stage === 'DONE' ? momentOf(day, now) : null,
    };
    const request = known
      ? await tx.maintenanceRequest.update({ where: { id: known.id }, data })
      : await tx.maintenanceRequest.create({
          data: {
            ...data,
            ...{ organizationId, propertyId: at.propertyId, unitId: at.unitId },
            tenantId: at.tenantId,
            // A visit lies ahead; it was heard of today.
            createdAt: stage === 'BOOKED' ? now : momentOf(day, now),
          },
        });
    const before = known ? { ...known, vendorName: vendorOf(known) } : HEARD_OF;
    const corrected = known && (known.title !== title || known.priority !== priority);
    await keepEvents(
      tx,
      { organizationId, maintenanceRequestId: request.id, actorId: session.subjectId },
      [
        ...(known ? [] : [{ kind: 'CREATED' }]),
        ...(corrected ? [{ kind: 'DETAILS_UPDATED' }] : []),
        ...whatHappened(before, { status, bookedFor, vendorName: by.vendorName }),
      ],
      now,
    );
    if (costCents)
      await tx.expense.create({
        data: {
          organizationId,
          propertyId: at.propertyId,
          unitId: at.unit && !at.unit.isImplicit ? at.unitId : null,
          category: 'REPAIRS',
          amount: centsToDecimal(costCents),
          occurredOn: day ?? now,
          description: title,
          vendor: by.vendorName,
        },
      });
    return { requestId: request.id, changed: status !== before.status };
  });
}
