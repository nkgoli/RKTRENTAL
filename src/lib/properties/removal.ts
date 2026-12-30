import type { Prisma, PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { removeStored } from '@/lib/storage/remove';

/**
 * A home or a property that was added by mistake can be deleted, with everything that is only about it.
 * What tells of people or of money is never deleted along: with that it can only be archived.
 */

type Client = PrismaClient | Prisma.TransactionClient;

/** A unit, or a property with all of its units. */
export type Place = { unitId: string } | { propertyId: string };

/** Counted, as a question names it: "2 leases". */
export type Removal = {
  /** What is kept, so that the place can't be deleted. */
  kept: string[];
  /** What is deleted with it. */
  gone: string[];
};

const files = { select: { kind: true, storageKey: true } } as const;
const ofUnit = {
  isImplicit: true,
  leases: { select: { status: true } },
  documents: files,
  listing: {
    select: { photos: { select: { id: true } }, _count: { select: { questions: true } } },
  },
  _count: {
    select: {
      ...{ maintenanceRequests: true, applications: true, applicationInvitations: true },
      ...{ expenses: true, repeatingCosts: true, notes: true },
      ...{ otherIncome: true, repeatingIncome: true },
    },
  },
} as const satisfies Prisma.UnitSelect;
const ofProperty = {
  documents: files,
  houseRules: { select: { removedAt: true, files: { select: { storageKey: true } } } },
  units: { select: ofUnit },
  _count: {
    select: {
      ...{ expenses: true, repeatingCosts: true, mortgages: true, payouts: true },
      ...{ otherIncome: true, repeatingIncome: true },
      // Those of its homes, and those of the building itself.
      ...{ maintenanceRequests: true, notes: true },
      ...{ values: true, roiAnalyses: true },
    },
  },
} as const satisfies Prisma.PropertySelect;

type UnitRow = Prisma.UnitGetPayload<{ select: typeof ofUnit }>;
type PropertyRow = Prisma.PropertyGetPayload<{ select: typeof ofProperty }>;
type Held = { units: UnitRow[]; property: Omit<PropertyRow, 'units'> | null };

/** All that hangs on a place, or null if there is none of that id. A house goes with its property. */
async function held(client: Client, organizationId: string, place: Place): Promise<Held | null> {
  if ('unitId' in place) {
    const unit = await client.unit.findFirst({
      where: { id: place.unitId, organizationId, isImplicit: false },
      select: ofUnit,
    });
    return unit && { units: [unit], property: null };
  }
  const found = await client.property.findFirst({
    where: { id: place.propertyId, organizationId },
    select: ofProperty,
  });
  if (!found) return null;
  const { units, ...property } = found;
  return { units, property };
}

const counted = (count: number, one: string, more = `${one}s`) =>
  count ? [`${count} ${count === 1 ? one : more}`] : [];

function removalOf({ units, property }: Held): Removal {
  const sum = (count: (unit: UnitRow) => number) =>
    units.reduce((total, unit) => total + count(unit), 0);
  const drafts = sum(({ leases }) => leases.filter(({ status }) => status === 'DRAFT').length);
  const documents = [...units, ...(property ? [property] : [])].flatMap((one) => one.documents);
  const photos = documents.filter(({ kind }) => kind === 'PHOTO').length;
  return {
    kept: [
      ...counted(sum(({ leases }) => leases.length) - drafts, 'lease'),
      ...counted(drafts, 'lease draft'),
      ...counted((property ?? units[0])._count.maintenanceRequests, 'repair'),
      ...counted(
        sum(({ _count }) => _count.applications),
        'application',
      ),
      ...counted((property ?? units[0])._count.expenses, 'cost'),
      ...counted((property ?? units[0])._count.repeatingCosts, 'repeating cost'),
      ...counted((property ?? units[0])._count.otherIncome, 'income entry', 'income entries'),
      ...counted(
        (property ?? units[0])._count.repeatingIncome,
        'repeating income entry',
        'repeating income entries',
      ),
      ...counted(property?._count.mortgages ?? 0, 'loan'),
      ...counted(property?._count.payouts ?? 0, 'owner payout'),
    ],
    gone: [
      ...counted(property ? sum(({ isImplicit }) => Number(!isImplicit)) : 0, 'unit'),
      ...counted(photos, 'photo'),
      ...counted(documents.length - photos, 'file'),
      ...counted(
        sum(({ listing }) => Number(Boolean(listing))),
        'listing',
      ),
      ...counted(
        sum(({ listing }) => listing?._count.questions ?? 0),
        'question',
      ),
      ...counted(
        sum(({ _count }) => _count.applicationInvitations),
        'invitation',
      ),
      ...counted(property?.houseRules.filter((rule) => !rule.removedAt).length ?? 0, 'house rule'),
      ...counted((property ?? units[0])._count.notes, 'note'),
      ...counted(property?._count.values ?? 0, 'property value'),
      ...counted(property?._count.roiAnalyses ?? 0, 'ROI analysis'),
    ],
  };
}

export async function loadRemoval(
  organizationId: string,
  place: Place,
  client: Client = db,
): Promise<Removal | null> {
  const its = await held(client, organizationId, place);
  return its && removalOf(its);
}

/** Whoever wants to write something about the place waits until this is through, and then finds none. */
async function lockPlace(tx: Prisma.TransactionClient, organizationId: string, place: Place) {
  if ('unitId' in place) {
    await tx.$queryRaw`SELECT "id" FROM "Unit" WHERE "id" = ${place.unitId} AND "organizationId" = ${organizationId} FOR UPDATE`;
    return;
  }
  await tx.$queryRaw`SELECT "id" FROM "Property" WHERE "id" = ${place.propertyId} AND "organizationId" = ${organizationId} FOR UPDATE`;
  await tx.$queryRaw`SELECT "id" FROM "Unit" WHERE "propertyId" = ${place.propertyId} AND "organizationId" = ${organizationId} ORDER BY "id" FOR UPDATE`;
}

/**
 * Deletes a place, as long as nothing is there that has to be kept and only that goes along which the
 * question named. Otherwise nothing happens, and what is there now is the answer.
 */
export async function deletePlace(
  organizationId: string,
  place: Place,
  named: readonly string[],
  { client = db, remove }: { client?: PrismaClient; remove?: (key: string) => Promise<void> } = {},
): Promise<{ deleted: true } | { removal: Removal } | null> {
  const { keysOf } = await import('@/lib/listings/photos');
  type Done = { removal: Removal } | { keys: string[] };
  const done = await client.$transaction(async (tx): Promise<Done | null> => {
    await lockPlace(tx, organizationId, place);
    const its = await held(tx, organizationId, place);
    if (!its) return null;
    const removal = removalOf(its);
    if (removal.kept.length || removal.gone.join() !== named.join()) return { removal };

    const isUnit = 'unitId' in place;
    const unit = isUnit ? { id: place.unitId } : { propertyId: place.propertyId };
    const ofUnits = { organizationId, unit };
    await tx.document.deleteMany({
      where: isUnit ? ofUnits : { organizationId, OR: [{ unit }, unit] },
    });
    await tx.applicationInvitation.deleteMany({ where: ofUnits });
    // Households are only there for their applications.
    await tx.applicationGroup.deleteMany({ where: ofUnits });
    if (isUnit) await tx.unit.deleteMany({ where: { id: place.unitId, organizationId } });
    else await tx.property.deleteMany({ where: { id: place.propertyId, organizationId } });

    const { units, property } = its;
    const documents = [
      ...units.flatMap((one) => one.documents),
      ...(property
        ? [...property.documents, ...property.houseRules.flatMap(({ files }) => files)]
        : []),
    ];
    const shown = units.flatMap(({ listing }) => listing?.photos ?? []);
    return {
      keys: [
        ...documents.map(({ storageKey }) => storageKey),
        ...keysOf(
          organizationId,
          shown.map(({ id }) => id),
        ),
      ],
    };
  });
  if (!done || 'removal' in done) return done;
  await removeStored(done.keys, remove);
  return { deleted: true };
}
