import type { Prisma, PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { newId } from '@/lib/new-id';
import { getStorage } from '@/lib/storage/config';
import { webPictures } from '@/lib/storage/pictures';
import { removeStored } from '@/lib/storage/remove';
import { listWorkspacePhotos } from '@/lib/storage/service';
import type { FileTarget, StorageAdapter } from '@/lib/storage/types';
import { ListingError, PHOTO_WIDTHS, type PhotoSize } from './core';

/** The photos of a listing. They are copies, so nothing else of a landlord's files is ever public. */

type Client = PrismaClient | Prisma.TransactionClient;
type Storage = Pick<StorageAdapter, 'put' | 'get' | 'delete'>;

const SIZES = Object.keys(PHOTO_WIDTHS) as PhotoSize[];
export const photoKey = (organizationId: string, id: string, size: PhotoSize) =>
  `org/${organizationId}/listing/${id}-${size}.jpg`;
/** Where the copies of these photos of listings are. */
export const keysOf = (organizationId: string, ids: readonly string[]) =>
  ids.flatMap((id) => SIZES.map((size) => photoKey(organizationId, id, size)));

/** Every browser and every place that takes an ad can show these. */
const TYPES = ['image/jpeg', 'image/png'];

/** What a listing of this home can show: its own photos, then those of its building. */
export async function photosFor(
  organizationId: string,
  { id, propertyId }: { id: string; propertyId: string },
  client: PrismaClient = db,
): Promise<{ id: string; name: string }[]> {
  const [home, building] = await Promise.all([
    listWorkspacePhotos(organizationId, { kind: 'unit', id }, client),
    listWorkspacePhotos(organizationId, { kind: 'property', id: propertyId }, client),
  ]);
  return [...home, ...building]
    .filter(({ mimeType }) => TYPES.includes(mimeType))
    .map(({ id, name }) => ({ id, name }));
}

export type Copy = { id: string; documentId: string; width: number; height: number };

/** Makes the public copies of these photos. What was made is gone again if one of them fails. */
export async function copyPhotos(
  organizationId: string,
  documentIds: readonly string[],
  { client = db, storage = getStorage() }: { client?: Client; storage?: Storage } = {},
): Promise<Copy[]> {
  const files = await client.document.findMany({
    where: { organizationId, id: { in: [...documentIds] }, kind: 'PHOTO' },
    select: { id: true, name: true, storageKey: true },
  });
  const copies: Copy[] = [];
  try {
    // One after the other: a large photo takes some memory.
    for (const { id: documentId, name, storageKey } of files) {
      const stored = await storage.get(storageKey);
      const [large, small] =
        (stored && (await webPictures(stored.body, [PHOTO_WIDTHS.large, PHOTO_WIDTHS.small]))) ??
        [];
      if (!large || !small)
        throw new ListingError(`“${name}” can’t be shown. Choose another photo.`, 'photos');
      const id = newId();
      copies.push({ id, documentId, width: large.width, height: large.height });
      await storage.put(photoKey(organizationId, id, 'large'), large.body, 'image/jpeg');
      await storage.put(photoKey(organizationId, id, 'small'), small.body, 'image/jpeg');
    }
  } catch (error) {
    await removeCopies(
      organizationId,
      copies.map(({ id }) => id),
      storage,
    );
    throw error;
  }
  return copies;
}

export const removeCopies = (
  organizationId: string,
  ids: readonly string[],
  storage?: Pick<Storage, 'delete'>,
) => removeStored(keysOf(organizationId, ids), storage && ((key) => storage.delete(key)));

/**
 * Takes a photo out of the listings it no longer belongs in, now that it shows another place, or none. A
 * listing shows its home and that home's building. Gives the copies that go with it.
 */
export async function leaveListings(
  tx: Prisma.TransactionClient,
  organizationId: string,
  documentId: string,
  place: FileTarget | null,
): Promise<string[]> {
  const shown = await tx.listingPhoto.findMany({
    where: { organizationId, documentId },
    select: {
      id: true,
      listing: { select: { unitId: true, unit: { select: { propertyId: true } } } },
    },
  });
  const stays = {
    unit: ({ listing }: (typeof shown)[number]) => listing.unitId === place?.id,
    property: ({ listing }: (typeof shown)[number]) => listing.unit.propertyId === place?.id,
  };
  const isStill = place?.kind === 'unit' || place?.kind === 'property' ? stays[place.kind] : null;
  const gone = shown.filter((photo) => !isStill?.(photo)).map(({ id }) => id);
  await tx.listingPhoto.deleteMany({ where: { id: { in: gone } } });
  return keysOf(organizationId, gone);
}

/** The copies of a photo that is about to be deleted. They go with it. */
export async function copiesOf(
  tx: Prisma.TransactionClient,
  organizationId: string,
  documentId: string,
): Promise<string[]> {
  const rows = await tx.listingPhoto.findMany({
    where: { organizationId, documentId },
    select: { id: true },
  });
  return keysOf(
    organizationId,
    rows.map(({ id }) => id),
  );
}
