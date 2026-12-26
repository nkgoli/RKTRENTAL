import { db } from '@/lib/db/client';
import { openParts, openSince } from '@/lib/listings/offered';
import { photoKey } from '@/lib/listings/photos';
import type { PhotoSize } from '@/lib/listings/core';
import { getStorage } from '@/lib/storage/config';

export const runtime = 'nodejs';

const missing = () => new Response('Not found', { status: 404 });

/** GET /rent/:landlord/:home/photos/:photo-small.jpg — for everybody, as long as the home is offered. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ landlord: string; home: string; file: string }> },
) {
  const { landlord, home, file } = await params;
  const [, id, size] = /^(.+)-(small|large)\.jpg$/.exec(file) ?? [];
  if (!id) return missing();
  const photo = await db.listingPhoto.findFirst({
    where: { id, listing: { slug: home, organization: { listingSlug: landlord } } },
    select: { organizationId: true, listing: { select: openParts } },
  });
  if (!photo || !openSince(photo.listing)) return missing();
  const stored = await getStorage().get(photoKey(photo.organizationId, id, size as PhotoSize));
  if (!stored) return missing();
  return new Response(Buffer.from(stored.body), {
    headers: {
      'content-type': 'image/jpeg',
      'content-length': String(stored.body.byteLength),
      // Not for long: once the home is taken, its photos are gone as well.
      'cache-control': 'public, max-age=3600',
      'x-content-type-options': 'nosniff',
    },
  });
}
