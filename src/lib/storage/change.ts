import type { Prisma, PrismaClient } from '@prisma/client';
import { actsOn, placeOf } from './acts';
import { HOLDS, lastPlace, lockPhotos } from './gallery';
import { isFileKind } from './kinds';
import { removeStored } from './remove';
import type { DocumentKindValue, FileTarget, StoredDocument } from './types';
import { forbiddenError, notFoundError, StorageError, validationError } from './types';
import { MAX_CAPTION, typedFileName } from './validation';

/** What somebody changes about a file. What isn't given stays. */
export type FileChange = {
  name?: string;
  kind?: DocumentKindValue;
  /** Without words, there is none. */
  caption?: string;
  target?: FileTarget;
  /** Whether it stays out of the lease's next version. */
  leftOut?: boolean;
};

export type FilePatch = Partial<
  Pick<
    StoredDocument,
    'name' | 'kind' | 'caption' | 'leaseId' | 'propertyId' | 'unitId' | 'leftOutAt'
  >
>;

export const SENT = {
  lease: 'This file is part of a lease that was sent, so it stays as it is.',
  statement: 'This deposit statement was sent, so it stays as it is.',
};

/** The place whose photos it is among. */
const galleryPlace = (document: StoredDocument) =>
  document.kind === 'PHOTO' ? placeOf(document) : null;

const isSame = (a: FileTarget | null, b: FileTarget | null) =>
  a?.kind === b?.kind && a?.id === b?.id;

/** What a change comes to for a file, or why it can't be. */
export function planChange(
  document: StoredDocument,
  { name, kind, caption, target, leftOut }: FileChange,
  now: Date,
): FilePatch {
  const at = placeOf(document);
  if (!at) throw forbiddenError('This file can’t be changed here.');
  const { sentWith, ofRepair, leave } = actsOn(document);
  const patch: FilePatch = {};
  if (name !== undefined && name.trim() !== document.name)
    patch.name = typedFileName(name, document);
  if (kind !== undefined && kind !== document.kind) {
    if (!isFileKind(kind)) throw validationError('Choose a type.', 'kind');
    if (ofRepair) throw validationError('This photo belongs to a repair.', 'kind');
    if (kind === 'PHOTO' && !document.mimeType.startsWith('image/'))
      throw validationError('Only a picture can be a photo.', 'kind');
    patch.kind = kind;
  }
  if (target && !isSame(target, at)) {
    if (!['lease', 'unit', 'property'].includes(target.kind))
      throw validationError('Choose where it belongs.', 'target');
    if (ofRepair) throw validationError('This photo belongs to a repair.', 'target');
    Object.assign(patch, { leaseId: null, unitId: null, propertyId: null });
    patch[HOLDS[target.kind as 'lease' | 'unit' | 'property']] = target.id;
  }
  if (caption !== undefined && (kind ?? document.kind) === 'PHOTO') {
    const words = caption.replace(/\s+/gu, ' ').trim();
    if (words.length > MAX_CAPTION)
      throw validationError(`Use ${MAX_CAPTION} characters or fewer.`, 'caption');
    if (words !== (document.caption ?? '')) patch.caption = words || null;
  }
  if (sentWith && Object.keys(patch).length) throw forbiddenError(SENT[sentWith]);
  if (leftOut !== undefined && leftOut !== Boolean(document.leftOutAt)) {
    if (!leave)
      throw forbiddenError(
        sentWith === 'lease' ? 'This file was signed with the lease.' : 'Change its type instead.',
      );
    patch.leftOutAt = leftOut ? now : null;
  }
  return patch;
}

/** What a file is read with to know what can be done about it. */
export const withReferences = {
  maintenancePhoto: { select: { id: true } },
  depositLetterOf: { select: { id: true } },
  agreementFiles: {
    include: {
      agreement: {
        select: { version: true, signedAt: true, supersededAt: true, archiveStatus: true },
      },
    },
  },
} as const satisfies Prisma.DocumentInclude;

/**
 * Carries out a change. The lease is locked, so that nobody sends or deletes it meanwhile. A photo that
 * comes to a place counts toward its limit and stands last there; one that leaves a place is its cover no
 * more, and gone from the listings that showed it as a part of that place.
 */
export async function changeDocument(
  client: PrismaClient,
  known: StoredDocument,
  plan: (document: StoredDocument) => FilePatch,
  limitOf: (target: FileTarget) => number | null,
): Promise<StoredDocument> {
  const { organizationId, id } = known;
  const { leaveListings } = await import('@/lib/listings/photos');
  const { changed, copies } = await client.$transaction(async (tx) => {
    const then = { ...known, ...plan(known) };
    const leases = new Set([known.leaseId, then.leaseId].filter((leaseId) => leaseId !== null));
    for (const leaseId of [...leases].sort())
      await tx.$queryRaw`SELECT "id" FROM "Lease" WHERE "id" = ${leaseId} FOR UPDATE`;
    const [from, to] = [galleryPlace(known), galleryPlace(then)];
    const moves = !isSame(from, to);
    const places = [from, to].filter((place) => place !== null);
    for (const place of moves ? places.toSorted((a, b) => (a.id < b.id ? -1 : 1)) : [])
      await lockPhotos(tx, organizationId, place);

    // Whoever changes it at the same time waits, and then sees what it has become.
    await tx.$queryRaw`SELECT "id" FROM "Document" WHERE "id" = ${id} FOR UPDATE`;
    const row = await tx.document.findFirst({
      where: { id, organizationId },
      include: withReferences,
    });
    if (!row) throw notFoundError('This file was deleted.');
    const document = { ...row, sizeBytes: Number(row.sizeBytes) };
    if (document.kind !== known.kind || !isSame(placeOf(document), placeOf(known)))
      throw new StorageError('This file has changed. Reload the page.', 'VALIDATION', 409);

    const left = moves && from ? await leaveListings(tx, organizationId, id, to) : [];
    const position = {
      isCover: false,
      sortOrder: moves && to ? await lastPlace(tx, organizationId, to, limitOf(to)) : null,
    };
    return {
      copies: left,
      changed: await tx.document.update({
        where: { id },
        data: { ...plan(document), ...(moves && position) },
        include: withReferences,
      }),
    };
  });
  await removeStored(copies);
  return { ...changed, sizeBytes: Number(changed.sizeBytes) };
}
