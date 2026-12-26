import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import sharp from 'sharp';
import type { ListingInput } from '@/lib/listings/core';
import { saveListing } from '@/lib/listings/store';
import { createLandlord } from './landlord';

/** Files that are gone with their test. */
export function memory() {
  const files = new Map<string, Uint8Array>();
  return {
    files,
    keys: () => [...files.keys()].sort(),
    put: async (key: string, body: Uint8Array) => void files.set(key, new Uint8Array(body)),
    get: async (key: string) => {
      const body = files.get(key);
      return body ? { body, contentType: 'image/jpeg' } : null;
    },
    delete: async (key: string) => void files.delete(key),
  };
}

const picture = sharp({ create: { width: 800, height: 500, channels: 3, background: '#7799aa' } })
  .jpeg()
  .toBuffer();

/** A landlord with two managers and a vacant home on 1 Maple St, and what it takes to offer it. */
export async function listingLandlord(client: PrismaClient, now: Date, name = 'Harbor Homes') {
  const landlord = await createLandlord(client, now);
  const { organizationId } = landlord;
  await client.organization.update({ where: { id: organizationId }, data: { name } });
  const property = await client.property.findFirstOrThrow({ where: { organizationId } });
  const manager = async (name: string, data: Partial<Prisma.UserUncheckedCreateInput> = {}) => {
    const email = `${name.toLowerCase()}-${randomUUID()}@example.test`;
    const about = { organizationId, name, email, role: 'MANAGER' as const, passwordHash: 'x' };
    return client.user.create({ data: { ...about, ...data } });
  };
  const jordan = await manager('Jordan');
  const casey = await manager('Casey');
  const vacant = async (data: Prisma.UnitUncheckedUpdateInput = {}) => {
    const id = await landlord.home();
    const size = { bedrooms: 2, bathrooms: '1', squareFeet: 900 };
    await client.unit.update({ where: { id }, data: { status: 'VACANT', ...size, ...data } });
    return id;
  };
  const unitId = await vacant();
  const storage = memory();
  const photo = async (name: string, data: Partial<Prisma.DocumentUncheckedCreateInput> = {}) => {
    const { id, storageKey } = await client.document.create({
      data: {
        organizationId,
        ...(!data.propertyId && { unitId }),
        kind: 'PHOTO',
        name,
        storageKey: `org/${organizationId}/${randomUUID()}`,
        mimeType: 'image/jpeg',
        sizeBytes: 1000,
        ...data,
      },
    });
    await storage.put(storageKey, await picture);
    return id;
  };
  const says = (over: Partial<ListingInput> = {}): ListingInput => ({
    rentCents: 185_000,
    depositCents: 185_000,
    moveInFeeCents: null,
    freeOn: null,
    pets: null,
    text: null,
    phone: null,
    showsAddress: true,
    photos: [],
    ...over,
  });
  /** Offers the home, or changes what it says. */
  const list = (
    over: Partial<ListingInput> = {},
    { by = jordan.id, at = now, unit = unitId } = {},
  ) =>
    saveListing({ organizationId, subjectId: by }, unit, says(over), { client, now: at, storage });
  return {
    ...{ ...landlord, property, manager, jordan, casey },
    ...{ vacant, unitId, storage, photo, says, list },
  };
}
export type ListingLandlord = Awaited<ReturnType<typeof listingLandlord>>;
