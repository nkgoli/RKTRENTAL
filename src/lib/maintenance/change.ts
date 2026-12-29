import { MaintenanceStatus, type Prisma } from '@prisma/client';
import type { AuthSession } from '@/lib/auth/session';
import { db } from '@/lib/db/client';
import { startOfUtcDay } from '@/lib/ledger/core';
import { dayIn } from '@/lib/reader-day';
import { parseIsoDate } from '@/lib/tenants/validation';
import { MaintenanceError } from './error';
import { keepEvents, whatHappened } from './history';
import { movePhotos } from './photos';
import { assertResident, placeOf } from './places';
import { enteredByManager, momentOn, reportedAt } from './reported';
import { assertRepairer, wordsOf } from './service';
import { doneBy, vendorOf, vendorTyped } from './vendors';
import { movedText, parseWhere, whereValue } from './where';

/** A repair as its editor sends it. What is left out stays as it is. */
export type RepairChange = {
  title: string;
  description: string;
  priority: string;
  status: string;
  /** Where it is: "unit:" or "property:", and the id of that. */
  place?: string;
  /** Who does it, by name. Empty for nobody. */
  vendor?: string;
  /** Days, like "2026-12-03", or empty. */
  bookedFor?: string;
  finishedOn?: string;
  /** Who told of it and when, where the office wrote it down. */
  tenantId?: string;
  reportedOn?: string;
  /** Which version was opened. */
  updatedAt: string;
};

const DAY_MS = 86_400_000;
const dayOf = (date: Date | null) => date?.toISOString().slice(0, 10) ?? '';

/** The day somebody comes. One that has passed is written down as well. */
function bookedDay(typed: string, now: Date): Date | null {
  if (!typed) return null;
  const day = parseIsoDate(typed);
  if (!day || day.getUTCFullYear() < 2000) throw new MaintenanceError('Enter a date.', 'bookedFor');
  if (day.getTime() > startOfUtcDay(now).getTime() + 366 * DAY_MS)
    throw new MaintenanceError('Check the year.', 'bookedFor');
  return day;
}

function finishedAt(typed: string, now: Date, zone?: string): Date {
  const at = momentOn(typed, now, zone);
  if (at === 'ahead') throw new MaintenanceError('This date is in the future.', 'finishedOn');
  if (!at) throw new MaintenanceError('Enter a date.', 'finishedOn');
  return at;
}

type Known = Prisma.MaintenanceRequestGetPayload<{
  include: {
    property: { select: { id: true; name: true } };
    unit: { select: { number: true; isImplicit: true } };
    vendor: { select: { name: true } };
    events: { select: { kind: true; actor: { select: { role: true } } } };
  };
}>;

/** Who told of it, and when. What a tenant sent says that itself. */
async function reportedBy(
  tx: Prisma.TransactionClient,
  known: Known,
  { tenantId, reportedOn }: RepairChange,
  propertyId: string,
  now: Date,
  zone?: string,
): Promise<Pick<Known, 'tenantId' | 'createdAt'>> {
  if (!enteredByManager(known)) return known;
  const from = tenantId === undefined ? known.tenantId : tenantId || null;
  // Somebody who has moved out since stays the one it came from.
  if (from && (from !== known.tenantId || propertyId !== known.propertyId))
    await assertResident(tx, known.organizationId, { propertyId }, from);
  // The same day keeps its time.
  const at =
    reportedOn === undefined || reportedOn === dayIn(zone, known.createdAt)
      ? known.createdAt
      : reportedAt(reportedOn, now, zone);
  if (typeof at === 'string') throw new MaintenanceError(at, 'reportedOn');
  return { tenantId: from, createdAt: at };
}

/** When somebody comes, and when it was done, as far as its status has either. */
function daysOf(
  known: Known,
  status: MaintenanceStatus,
  { bookedFor = dayOf(known.bookedFor), finishedOn }: RepairChange,
  now: Date,
  zone?: string,
): Pick<Known, 'bookedFor' | 'completedAt'> {
  if (status === 'NEW') return { bookedFor: null, completedAt: null };
  if (status === 'CANCELLED') return { bookedFor: known.bookedFor, completedAt: null };
  if (status !== 'DONE') {
    const same = bookedFor === dayOf(known.bookedFor);
    return { bookedFor: same ? known.bookedFor : bookedDay(bookedFor, now), completedAt: null };
  }
  const was = known.completedAt ? dayIn(zone, known.completedAt) : '';
  const same = known.status === 'DONE' && (finishedOn === undefined || finishedOn === was);
  return {
    bookedFor: known.bookedFor,
    completedAt: same
      ? known.completedAt
      : finishedOn === undefined
        ? now
        : finishedAt(finishedOn, now, zone),
  };
}

const isSame = (a: Date | null, b: Date | null) => a?.getTime() === b?.getTime();

/**
 * Puts everything right about a repair that the office can, in one commit with its history. Returns the
 * properties whose pages show it, now or before.
 */
export async function changeRepair(
  session: AuthSession,
  requestId: string,
  input: RepairChange,
  { client = db, now = new Date() } = {},
): Promise<{ propertyIds: string[] }> {
  assertRepairer(session);
  const { organizationId, zone } = session;
  const words = wordsOf(input);
  const vendor = input.vendor === undefined ? undefined : vendorTyped(input.vendor);
  const status = Object.values(MaintenanceStatus).find((one) => one === input.status);
  if (!status) throw new MaintenanceError('Choose a status.', 'status');
  const revision = new Date(input.updatedAt);
  if (!Number.isFinite(revision.getTime()))
    throw new MaintenanceError('Refresh this repair before saving. Your changes are still here.');
  return client.$transaction(async (tx) => {
    const known = await tx.maintenanceRequest.findFirst({
      where: { id: requestId, organizationId },
      include: {
        property: { select: { id: true, name: true } },
        unit: { select: { number: true, isImplicit: true } },
        vendor: { select: { name: true } },
        events: {
          where: { kind: 'CREATED' },
          select: { kind: true, actor: { select: { role: true } } },
        },
      },
    });
    if (!known) throw new MaintenanceError('This repair was removed.');
    const place = input.place ?? whereValue(known);
    const to =
      place === whereValue(known) ? null : await placeOf(tx, organizationId, parseWhere(place));
    const { propertyId, unitId } = to ?? known;
    const { tenantId, createdAt } = await reportedBy(tx, known, input, propertyId, now, zone);
    const { vendorId, vendorName } = await doneBy(tx, known, vendor);
    const { bookedFor, completedAt } = daysOf(known, status, input, now, zone);
    const steps = whatHappened(
      { ...known, vendorName: vendorOf(known) },
      { status, vendorName, bookedFor },
    );
    const corrected =
      words.title !== known.title ||
      words.description !== known.description ||
      words.priority !== known.priority ||
      tenantId !== known.tenantId ||
      !isSame(createdAt, known.createdAt) ||
      // A new status says for itself that its days have changed.
      (status === known.status &&
        (!isSame(completedAt, known.completedAt) || Boolean(known.bookedFor && !bookedFor)));
    if (!corrected && !to && !steps.length) return { propertyIds: [propertyId] };
    // Whoever saves second is told, and nothing is written twice.
    const { count } = await tx.maintenanceRequest.updateMany({
      where: { id: requestId, organizationId, updatedAt: revision },
      data: {
        ...words,
        ...{ status, propertyId, unitId, tenantId, createdAt },
        ...{ vendorId, vendorName, bookedFor, completedAt },
      },
    });
    if (!count)
      throw new MaintenanceError(
        'This repair changed since you opened it. Your changes are still here. Open the latest version in another tab to compare before reloading.',
      );
    if (to) await movePhotos(tx, organizationId, [requestId], to);
    const by = { organizationId, maintenanceRequestId: requestId, actorId: session.subjectId };
    // Nobody wrote down who entered an old one. The office did, now that it says who told of it.
    if (enteredByManager(known) && !enteredByManager({ ...known, tenantId }))
      await tx.maintenanceEvent.create({
        data: { ...by, kind: 'CREATED', createdAt: known.createdAt },
      });
    await keepEvents(
      tx,
      by,
      [
        ...(corrected ? [{ kind: 'DETAILS_UPDATED' }] : []),
        ...(to ? [{ kind: 'MOVED', body: movedText(known, to) }] : []),
        ...steps,
      ],
      now,
    );
    return { propertyIds: [...new Set([known.propertyId, propertyId])] };
  });
}
