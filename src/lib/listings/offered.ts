import type { Prisma, PrismaClient } from '@prisma/client';
import type { Company } from '@/lib/company/core';
import { companyOf, companyParts } from '@/lib/company/load';
import { db } from '@/lib/db/client';
import { byNumber } from '@/lib/homes/plan';
import { toCents } from '@/lib/ledger/core';
import { unitName } from '@/lib/properties/format';
import { dayIn } from '@/lib/reader-day';
import { kindOf, sizeOf, type Offered } from './core';

/** What is open to everybody, and until when. */

type Client = PrismaClient | Prisma.TransactionClient;

/** Everybody has signed: here, or on paper before the app knew the lease. */
const SIGNED = {
  OR: [
    { eSignStatus: { in: ['SIGNED', 'SIGNED_ELSEWHERE'] } },
    { agreements: { some: { supersededAt: null, signedAt: { not: null } } } },
  ],
} satisfies Prisma.LeaseWhereInput;

const signedLeases = {
  where: SIGNED,
  select: { signedAt: true, createdAt: true, startDate: true },
} satisfies Prisma.Unit$leasesArgs;
type SignedLease = { signedAt: Date | null; createdAt: Date; startDate: Date };

type Since = {
  openSince: Date | null;
  unit: {
    status: string;
    property: { archivedAt: Date | null };
    leases: SignedLease[];
  };
};

/** What `openSince` needs to know of a listing. */
export const openParts = {
  openSince: true,
  unit: {
    select: {
      status: true,
      property: { select: { archivedAt: true } },
      leases: signedLeases,
    },
  },
} satisfies Prisma.ListingSelect;

const dayOf = (date: Date) => date.toISOString().slice(0, 10);

/**
 * Whether somebody signed after the home was offered. Nobody knows when a lease on paper was signed:
 * one that had begun by then is that of the tenants before, and was only written down later.
 */
const signedSince = ({ signedAt, createdAt, startDate }: SignedLease, since: Date) =>
  signedAt ? signedAt > since : createdAt > since && dayOf(startDate) >= dayOf(since);

/** Since when a home is offered, or null: once somebody has signed for it, it isn't any more. */
export function openSince({ openSince: since, unit }: Since): Date | null {
  if (!since || unit.property.archivedAt || unit.status === 'ARCHIVED') return null;
  return unit.leases.some((lease) => signedSince(lease, since)) ? null : since;
}

const shown = {
  id: true,
  organizationId: true,
  unitId: true,
  openedById: true,
  slug: true,
  openSince: true,
  deposit: true,
  moveInFee: true,
  freeOn: true,
  pets: true,
  text: true,
  phone: true,
  showsAddress: true,
  photos: {
    select: { id: true, width: true, height: true },
    orderBy: { position: 'asc' },
  },
  unit: {
    select: {
      status: true,
      number: true,
      isImplicit: true,
      bedrooms: true,
      bathrooms: true,
      squareFeet: true,
      listedRent: true,
      amenities: true,
      hasBalconyPatio: true,
      property: {
        select: {
          name: true,
          type: true,
          street: true,
          city: true,
          state: true,
          postalCode: true,
          hasSharedLaundry: true,
          archivedAt: true,
        },
      },
      leases: signedLeases,
    },
  },
} satisfies Prisma.ListingSelect;
export type ListingRow = Prisma.ListingGetPayload<{ select: typeof shown }>;

type Place = Pick<ListingRow['unit'], 'bedrooms' | 'number' | 'isImplicit'> & {
  property: Pick<ListingRow['unit']['property'], 'type' | 'street' | 'city'>;
};

export const kindOfHome = ({ bedrooms, number, property }: Omit<Place, 'isImplicit'>) =>
  kindOf({ bedrooms, number, inBuilding: property.type === 'MULTI_UNIT', city: property.city });
const streetOf = ({ property: { street }, number, isImplicit }: Place) =>
  isImplicit ? street : `${street}, ${unitName(number)}`;

/** What a home goes by for people who don't know it: its address, if that may be shown. */
export const titleOf = (unit: Place, showsAddress: boolean): string =>
  showsAddress ? streetOf(unit) : kindOfHome(unit);

/** What everybody may know of a home, and nothing else. */
export function offered(row: ListingRow): Offered {
  const { slug, unit, showsAddress, deposit, moveInFee, freeOn, pets, text, phone, photos } = row;
  const { property } = unit;
  return {
    slug,
    title: titleOf(unit, showsAddress),
    place: showsAddress ? `${property.city}, ${property.state} ${property.postalCode}` : null,
    kind: kindOfHome(unit),
    size: sizeOf({
      bedrooms: unit.bedrooms,
      bathrooms: unit.bathrooms && Number(unit.bathrooms),
      squareFeet: unit.squareFeet,
    }),
    rentCents: unit.listedRent ? toCents(unit.listedRent) : 0,
    depositCents: deposit && toCents(deposit),
    moveInFeeCents: moveInFee && toCents(moveInFee),
    freeOn: freeOn && dayOf(freeOn),
    pets,
    // A building's laundry can be written down with the home as well.
    features: [
      ...new Set([
        ...unit.amenities,
        ...(property.hasSharedLaundry ? ['Shared laundry'] : []),
        ...(unit.hasBalconyPatio ? ['Balcony or patio'] : []),
      ]),
    ],
    text,
    phone,
    photos,
  };
}

/** Whose homes they are. How else to reach them, only a listing says. */
export type Landlord = Pick<Company, 'name' | 'logo'> & { slug: string };

async function landlordBy(
  slug: string,
  client: Client,
): Promise<(Landlord & { id: string }) | null> {
  const row = await client.organization.findUnique({
    where: { listingSlug: slug },
    select: { id: true, ...companyParts },
  });
  if (!row) return null;
  const { name, logo } = companyOf(row);
  return { id: row.id, name, logo, slug };
}

/** A landlord's homes that are free, by their addresses. Null: nobody goes by this one. */
export async function openHomes(
  landlordSlug: string,
  client: Client = db,
): Promise<{ landlord: Landlord; homes: Offered[] } | null> {
  const found = await landlordBy(landlordSlug, client);
  if (!found) return null;
  const { id, ...landlord } = found;
  const rows = await client.listing.findMany({
    where: { organizationId: id, openSince: { not: null } },
    select: shown,
  });
  return {
    landlord,
    homes: rows
      .filter(openSince)
      .map(offered)
      .sort((a, b) => a.rentCents - b.rentCents || byNumber.compare(a.title, b.title)),
  };
}

export type OpenHome = {
  landlord: Landlord;
  home: Offered;
  listing: Pick<ListingRow, 'id' | 'organizationId' | 'unitId' | 'openedById'>;
};

/** One home by the address of its page. `home` is null once nobody can have it any more. */
export async function openHome(
  landlordSlug: string,
  homeSlug: string,
  client: Client = db,
): Promise<OpenHome | { landlord: Landlord; home: null } | null> {
  const found = await landlordBy(landlordSlug, client);
  if (!found) return null;
  const { id: organizationId, ...landlord } = found;
  const row = await client.listing.findUnique({
    where: { organizationId_slug: { organizationId, slug: homeSlug } },
    select: shown,
  });
  if (!row) return null;
  if (!openSince(row)) return { landlord, home: null };
  const { id, unitId, openedById } = row;
  return {
    landlord,
    home: offered(row),
    listing: { id, organizationId, unitId, openedById },
  };
}

/** The listing of a home, for the one who offers it. */
export type OpenListing = {
  /** The day it was opened. */
  since: string;
  /** The first part of its address. */
  landlord: string;
  home: Offered;
};

/** Which of these homes are offered, and what everybody sees of them. */
export async function openListings(
  organizationId: string,
  unitIds: string[],
  client: Client = db,
  /** Of the one who offers them. */
  zone?: string,
): Promise<Map<string, OpenListing>> {
  const rows = await client.listing.findMany({
    where: { organizationId, unitId: { in: unitIds }, openSince: { not: null } },
    select: { ...shown, organization: { select: { listingSlug: true } } },
  });
  return new Map(
    rows.flatMap((row): [string, OpenListing][] => {
      const since = openSince(row);
      const landlord = row.organization.listingSlug;
      return since && landlord
        ? [[row.unitId, { since: dayIn(zone, since), landlord, home: offered(row) }]]
        : [];
    }),
  );
}
