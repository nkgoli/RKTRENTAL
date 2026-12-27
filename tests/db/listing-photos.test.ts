import type { PrismaClient } from '@prisma/client';
import sharp from 'sharp';
import { afterAll, describe, expect, it, vi } from 'vitest';

/** What the app finds as its database and its files. */
const app = vi.hoisted(() => ({ client: null as unknown, storage: null as unknown }));
vi.mock('@/lib/db/client', () => ({
  get db() {
    return app.client;
  },
}));
vi.mock('@/lib/storage/config', () => ({ getStorage: () => app.storage }));

import { GET } from '@/app/rent/[landlord]/[home]/photos/[file]/route';
import { connect } from '@/lib/db/connect';
import { closeListing } from '@/lib/listings/store';
import { createPrismaFileService } from '@/lib/storage/service';
import { listingLandlord, type ListingLandlord } from './listing-landlord';
import { rolledBack } from './rolled-back';

const now = new Date('2026-12-24T15:00:00.000Z');

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('photos of a listing (PostgreSQL)', () => {
  const prisma = connect();
  afterAll(() => prisma.$disconnect());

  const test = (run: (at: ListingLandlord & { client: PrismaClient }) => Promise<void>) =>
    rolledBack(prisma, async (client) => {
      const landlord = await listingLandlord(client, now);
      Object.assign(app, { client, storage: landlord.storage });
      await run({ client, ...landlord });
    });
  const publicFiles = ({ storage }: ListingLandlord) =>
    storage.keys().filter((key) => key.includes('/listing/'));

  it('are there for everybody, as long as the home is offered', () =>
    test(async (at) => {
      const { client, organizationId, unitId, photo, list, storage } = at;
      const { href } = await list({ photos: [await photo('Door.jpg')] });
      const [, , landlord, home] = href.split('/');
      const { id } = await client.listingPhoto.findFirstOrThrow({ where: { organizationId } });
      const open = (file: string, over = {}) =>
        GET(new Request('https://homes.example.test/'), {
          params: Promise.resolve({ landlord, home, file, ...over }),
        });
      const found = await open(`${id}-small.jpg`);
      expect([found.status, found.headers.get('content-type')]).toEqual([200, 'image/jpeg']);
      expect(found.headers.get('cache-control')).toBe('public, max-age=3600');
      expect(found.headers.get('x-content-type-options')).toBe('nosniff');
      const { width } = await sharp(Buffer.from(await found.arrayBuffer())).metadata();
      expect(width).toBe(640);
      expect((await open(`${id}-large.jpg`)).status).toBe(200);

      const missing = async (file: string, over?: object) => (await open(file, over)).status;
      for (const file of ['', id, `${id}.jpg`, `${id}-huge.jpg`, `${id}-small.png`, '-small.jpg'])
        expect(await missing(file), file).toBe(404);
      expect(await missing('../../photo-small.jpg')).toBe(404);
      // Only at the address of its own home.
      const other = await listingLandlord(client, now);
      const theirs = (await other.list()).href.split('/');
      expect(await missing(`${id}-small.jpg`, { landlord: theirs[2] })).toBe(404);
      expect(await missing(`${id}-small.jpg`, { landlord: theirs[2], home: theirs[3] })).toBe(404);

      const kept = storage.files.get(publicFiles(at)[0])!;
      storage.files.delete(publicFiles(at)[0]);
      expect(await missing(`${id}-large.jpg`)).toBe(404);
      expect(kept.byteLength).toBeGreaterThan(100);
      await closeListing(organizationId, unitId, client);
      expect(await missing(`${id}-small.jpg`)).toBe(404);
    }));

  it('are gone from the page once the photo is deleted', () =>
    test(async (at) => {
      const { client, organizationId, unitId, jordan, photo, list } = at;
      const [door, hall] = [await photo('Door.jpg'), await photo('Hall.jpg')];
      await list({ photos: [door, hall] });
      expect(publicFiles(at)).toHaveLength(4);
      const actor = { organizationId, subjectId: jordan.id, role: 'MANAGER' as const };
      await (await createPrismaFileService()).delete(actor, door);
      const rows = await client.listingPhoto.findMany({ where: { listing: { unitId } } });
      expect(rows.map(({ documentId }) => documentId)).toEqual([hall]);
      expect(publicFiles(at)).toHaveLength(2);
      expect(publicFiles(at).every((key) => key.includes(rows[0].id))).toBe(true);
    }));
});
