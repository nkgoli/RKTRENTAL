import { randomInt } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import type { AuthSession } from '@/lib/auth/session';
import { db } from '@/lib/db/client';
import { stateLaw } from '@/lib/lease-create/state-leases';
import { stateCode, STATE_NAMES } from '@/lib/lease-create/us-states';
import { toCents, type Cents } from '@/lib/ledger/core';
import { lock, ONE_AT_A_TIME } from '@/lib/ledger/store';
import type { StorageAdapter } from '@/lib/storage/types';
import {
  ListingError,
  listingHref,
  slugOf,
  type DepositCap,
  type ListingInput,
  type Pets,
} from './core';
import { kindOfHome, openParts, openSince } from './offered';
import { copyPhotos, photosFor, removeCopies } from './photos';

/** What a landlord does with the listing of a home. */

type Options = {
  client?: PrismaClient;
  now?: Date;
  storage?: Pick<StorageAdapter, 'put' | 'get' | 'delete'>;
};

const homeOf = (organizationId: string, unitId: string, client: PrismaClient) =>
  client.unit.findFirst({
    where: {
      ...{ id: unitId, organizationId, status: { not: 'ARCHIVED' } },
      property: { archivedAt: null },
    },
    select: {
      id: true,
      propertyId: true,
      number: true,
      isImplicit: true,
      bedrooms: true,
      listedRent: true,
      marketRent: true,
      property: { select: { type: true, street: true, city: true, state: true } },
      listing: {
        include: {
          photos: { select: { id: true, documentId: true }, orderBy: { position: 'asc' } },
        },
      },
    },
  });

/** What its form starts with. */
export type ListingDraft = {
  rentCents: Cents;
  depositCents: Cents | null;
  moveInFeeCents: Cents | null;
  freeOn: string | null;
  pets: Pets | null;
  text: string;
  phone: string;
  showsAddress: boolean;
  /** All that can be shown, and those that are, in their order. */
  photos: { id: string; name: string }[];
  chosen: string[];
  depositCap: DepositCap | null;
};

function depositCap(state: string): DepositCap | null {
  const code = stateCode(state);
  const cap = stateLaw(code)?.depositMonths;
  if (!code || !cap) return null;
  const { months, rentUpTo, note } = cap;
  return { state: STATE_NAMES[code], months, rentUpTo, note };
}

/** The last listing of a home, or one that is mostly empty. Null: no such home. */
export async function listingDraft(
  organizationId: string,
  unitId: string,
  client: PrismaClient = db,
): Promise<ListingDraft | null> {
  const unit = await homeOf(organizationId, unitId, client);
  if (!unit) return null;
  const { listing } = unit;
  const [photos, company] = await Promise.all([
    photosFor(organizationId, unit, client),
    client.organization.findUniqueOrThrow({
      where: { id: organizationId },
      select: { phone: true },
    }),
  ]);
  const there = new Set(photos.map(({ id }) => id));
  const rentCents = toCents(unit.listedRent ?? unit.marketRent ?? 0);
  return {
    rentCents,
    // Like a new lease: as much as the rent, until somebody says something else.
    depositCents: listing ? listing.deposit && toCents(listing.deposit) : rentCents || null,
    moveInFeeCents: listing?.moveInFee ? toCents(listing.moveInFee) : null,
    freeOn: listing?.freeOn ? listing.freeOn.toISOString().slice(0, 10) : null,
    pets: listing?.pets ?? null,
    text: listing?.text ?? '',
    phone: (listing ?? company).phone ?? '',
    showsAddress: listing?.showsAddress ?? true,
    photos,
    chosen: (listing?.photos ?? []).flatMap(({ documentId }) =>
      there.has(documentId) ? documentId : [],
    ),
    depositCap: depositCap(unit.property.state),
  };
}

/** Easy to read out: without 0 and o, 1 and l. */
const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789';
const someLetters = () =>
  Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join('');

/** The first part of the address of all their listings. It stays, even if the company is renamed. */
async function landlordSlug(tx: Prisma.TransactionClient, organizationId: string) {
  const where = { id: organizationId };
  const { name, listingSlug } = await tx.organization.findUniqueOrThrow({
    where,
    select: { name: true, listingSlug: true },
  });
  if (listingSlug) return listingSlug;
  const own = slugOf(name) || 'homes';
  await lock(tx, `listing-slug:${own}`);
  const alike = await tx.organization.findMany({
    where: { listingSlug: { startsWith: own } },
    select: { listingSlug: true },
  });
  const taken = new Set(alike.map((other) => other.listingSlug));
  let slug = own;
  // Of two with the same name, the second one gets a number.
  for (let number = 2; taken.has(slug); number++) slug = `${own}-${number}`;
  await tx.organization.update({ where, data: { listingSlug: slug } });
  return slug;
}

const money = (cents: Cents | null) => (cents === null ? null : (cents / 100).toFixed(2));

/** Opens the page of a home, or changes what it says. */
export async function saveListing(
  { organizationId, subjectId }: Pick<AuthSession, 'organizationId' | 'subjectId'>,
  unitId: string,
  { rentCents, depositCents, moveInFeeCents, photos, ...said }: ListingInput,
  { client = db, now = new Date(), storage }: Options = {},
): Promise<{ href: string }> {
  const again = () => new ListingError('A photo was removed. Choose again.', 'photos');
  const unit = await homeOf(organizationId, unitId, client);
  if (!unit) throw new ListingError('Home not found.');
  const usable = new Set((await photosFor(organizationId, unit, client)).map(({ id }) => id));
  if (!photos.every((id) => usable.has(id))) throw again();
  const had = new Set((unit.listing?.photos ?? []).map(({ documentId }) => documentId));
  // Made before anything is saved: large photos take a moment.
  const copies = await copyPhotos(
    organizationId,
    photos.filter((id) => !had.has(id)),
    { client, storage },
  );
  const useless = new Set(copies.map(({ id }) => id));
  let href: string;
  try {
    href = await client.$transaction(async (tx) => {
      await lock(tx, `listing:${unitId}`);
      const landlord = await landlordSlug(tx, organizationId);
      const before = await tx.listing.findUnique({
        where: { unitId_organizationId: { unitId, organizationId } },
        select: { id: true, ...openParts, photos: { select: { id: true, documentId: true } } },
      });
      const data = {
        ...said,
        deposit: money(depositCents),
        moveInFee: money(moveInFeeCents),
        // Changing what it says doesn't make it a new one.
        ...(!(before && openSince(before)) && { openSince: now, openedById: subjectId }),
      };
      const { id: listingId, slug } = before
        ? await tx.listing.update({ where: { id: before.id }, data })
        : await tx.listing.create({
            data: {
              ...data,
              organizationId,
              unitId,
              slug: `${slugOf(kindOfHome(unit))}-${someLetters()}`,
            },
          });
      await tx.unit.update({ where: { id: unitId }, data: { listedRent: money(rentCents) } });

      const copyOf = new Map((before?.photos ?? []).map(({ id, documentId }) => [documentId, id]));
      const gone = [...copyOf].flatMap(([documentId, id]) =>
        photos.includes(documentId) ? [] : id,
      );
      await tx.listingPhoto.deleteMany({ where: { id: { in: gone } } });
      for (const [position, documentId] of photos.entries()) {
        const id = copyOf.get(documentId);
        const copy = copies.find((one) => one.documentId === documentId);
        if (id) await tx.listingPhoto.update({ where: { id }, data: { position } });
        else if (!copy) throw again();
        else {
          await tx.listingPhoto.create({
            data: { ...copy, organizationId, listingId, position },
          });
          useless.delete(copy.id);
        }
      }
      for (const id of gone) useless.add(id);
      return listingHref(landlord, slug);
    }, ONE_AT_A_TIME);
  } catch (error) {
    await removeCopies(
      organizationId,
      copies.map(({ id }) => id),
      storage,
    );
    throw error;
  }
  await removeCopies(organizationId, [...useless], storage);
  return { href };
}

/** Takes the page of a home away. What it said is kept for the next time. */
export async function closeListing(
  organizationId: string,
  unitId: string,
  client: PrismaClient = db,
): Promise<void> {
  await client.listing.updateMany({
    where: { organizationId, unitId },
    data: { openSince: null },
  });
}
