import type { Prisma, PrismaClient } from '@prisma/client';
import { buildLeaseAccessWhere } from '@/lib/auth/policy';
import type { AuthSession } from '@/lib/auth/session';
import { db } from '@/lib/db/client';
import { homeName } from '@/lib/homes/plan';
import type { Offer } from '@/lib/homes/types';
import { agreementText, nextLeaseStart } from '@/lib/leases/core';
import {
  activeLeases,
  currentLease,
  goesOn,
  homesOf,
  isFormerLease,
  isTakenOver,
  joinedLater,
  lastDay,
  leaseAfter,
  neverStarted,
  nextStart,
  onLease,
  runningLease,
  runsThrough,
  spanOf,
  type ClosedLease,
  type LeasePeople,
  type LeaseSpan,
} from '@/lib/leases/current';
import { startAfter } from '@/lib/leases/next';
import { offersOn } from '@/lib/leasing/offers';
import { signedTerms, type WhenSigned } from '@/lib/esign/when-signed';
import { extrasOn, rentOn, rentTerms, type RentChange, type RentSchedule } from '@/lib/ledger/core';
import { extraViews, listed, wholeRent, type ExtraView, type Price } from '@/lib/ledger/extras';
import { comingRent, rentToday } from '@/lib/ledger/steps';
import { homeLeases, rentSchedule } from '@/lib/ledger/store';
import { reportedNearby } from '@/lib/maintenance/concerns';
import { galleryOf } from '@/lib/storage/gallery';
import type { FileService } from '@/lib/storage/service';
import {
  forbiddenError,
  notFoundError,
  type StorageAdapter,
  type StoredDocument,
} from '@/lib/storage/types';
import { loadTenantPayView, type TenantPayView } from '@/lib/tenant-pay';
import { managerContact, type Contact } from './contact';
import {
  leaseNotice,
  parseOccupants,
  withoutRenewal,
  type LeaseNotice,
  type OfferedLease,
} from './core';

type Client = PrismaClient;

/** The slice of the session the portal needs. Only an authenticated tenant yields a scope. */
export type TenantScope = Pick<AuthSession, 'role' | 'organizationId' | 'tenantId' | 'subjectId'>;

export class TenantPortalAccessError extends Error {
  readonly status = 404;
}

function requireTenantScope(scope: TenantScope): { organizationId: string; tenantId: string } {
  if (scope.role !== 'TENANT' || !scope.tenantId)
    throw new TenantPortalAccessError('Tenant access only');
  return { organizationId: scope.organizationId, tenantId: scope.tenantId };
}

const leaseInclude = {
  unit: {
    include: {
      property: {
        include: {
          _count: { select: { units: { where: { status: { not: 'ARCHIVED' as const } } } } },
        },
      },
      leases: homeLeases,
    },
  },
  tenants: { include: { tenant: true }, orderBy: { isPrimary: 'desc' as const } },
};

/** What decides how long a lease of the tenant's runs, its rent, and since when it is theirs. */
const ownLease = {
  id: true,
  unitId: true,
  status: true,
  startDate: true,
  endDate: true,
  term: true,
  moveOutDate: true,
  monthlyRent: true,
  rentDueDay: true,
  rentSteps: true,
  rentExtras: true,
  tenants: onLease,
  unit: { select: { leases: activeLeases } },
} satisfies Prisma.LeaseSelect;

/**
 * The tenant's lease. With a `leaseId` the lookup uses the shared access policy, so a lease
 * of another tenant (or another organization) resolves to null exactly like a missing one.
 * Without one, the tenant's own current lease is chosen first and then re-read through the
 * same policy, so there is a single place that decides who can see a lease. A renewed lease has
 * its renewal beside it: the one that runs today is the current one. Somebody who moved out has none,
 * and nor has somebody whom the renewal left out; `orLast` gives them the last one they had, for their
 * own papers and never for the home itself.
 */
export async function findTenantLeaseForPortal(
  scope: TenantScope,
  options: { leaseId?: string; orLast?: boolean; client?: Client; now?: Date } = {},
) {
  const { organizationId, tenantId } = requireTenantScope(scope);
  const client = options.client ?? db;
  let leaseId = options.leaseId;
  if (!leaseId) {
    const now = options.now ?? new Date();
    const own = await client.lease.findMany({
      where: {
        organizationId,
        status: options.orLast ? { not: 'DRAFT' } : 'ACTIVE',
        tenants: { some: { tenantId, organizationId } },
      },
      select: ownLease,
    });
    const homes = homesOf(own, now);
    const active = own.filter(({ status }) => status === 'ACTIVE');
    const [last] = own
      .filter(
        (lease) =>
          isFormerLease(lease, now) || (lease.status === 'ACTIVE' && !homes.has(lease.unitId)),
      )
      .sort((a, b) => lastDay(b).getTime() - lastDay(a).getTime());
    leaseId = (
      currentLease(
        active.filter(({ unitId }) => homes.has(unitId)),
        now,
      ) ?? (options.orLast ? last : undefined)
    )?.id;
  }
  if (!leaseId) return null;
  const where = buildLeaseAccessWhere(scope, leaseId);
  if (!where) return null;
  return client.lease.findFirst({ where, omit: agreementText, include: leaseInclude });
}

/** The tenant's leases of one home. What came before a renewal is still theirs to see. */
export async function tenantLeases(scope: TenantScope, unitId: string, client: Client = db) {
  const { organizationId, tenantId } = requireTenantScope(scope);
  return client.lease.findMany({
    where: { organizationId, unitId, tenants: { some: { tenantId, organizationId } } },
    select: ownLease,
  });
}

/**
 * The repairs of a tenancy: the tenant's own requests, anything raised on the home while they were on its
 * leases, renewed ones too, and what they reported about the building or a neighbor's home. What another
 * tenant asked for is not theirs to see, even while it is open.
 */
export function repairsOf(
  scope: TenantScope,
  lease: Pick<LeasePeople, 'startDate' | 'tenants'> & {
    unitId: string;
    unit: { propertyId: string; leases: readonly ClosedLease[] };
  },
  leases: Awaited<ReturnType<typeof tenantLeases>>,
): Prisma.MaintenanceRequestWhereInput {
  const { organizationId, tenantId } = requireTenantScope(scope);
  const since = (own: Pick<LeasePeople, 'startDate' | 'tenants'>): Date => {
    const me = own.tenants.find((person) => person.tenantId === tenantId);
    return (me && joinedLater(me, own)) ?? own.startDate;
  };
  const ofHome: Prisma.MaintenanceRequestWhereInput = {
    unitId: lease.unitId,
    OR: [
      { tenantId },
      { createdAt: { gte: since(lease) } },
      ...leases
        .filter((own) => own.status !== 'DRAFT' && !neverStarted(own))
        .map((own) => {
          const last = runsThrough(own, nextStart({ endDate: own.endDate, unit: lease.unit }));
          if (!last) return { createdAt: { gte: since(own) } };
          const after = new Date(last);
          after.setUTCDate(after.getUTCDate() + 1);
          return { createdAt: { gte: since(own), lt: after } };
        }),
    ],
  };
  return { organizationId, OR: [ofHome, reportedNearby(tenantId, lease.unit.propertyId)] };
}

/** Photos are the home's, and a copy of somebody's ID isn't for the others on the lease. */
const NOT_FILES: StoredDocument['kind'][] = ['PHOTO', 'ID'];

/** A lease's latest files, without the signed lease itself, which has its own page. */
const latestFiles = (client: Client, organizationId: string, leaseId: string) =>
  client.document.findMany({
    where: {
      organizationId,
      leaseId,
      kind: { notIn: NOT_FILES },
      agreementFiles: { none: { slot: 'LEASE' } },
      leftOutAt: null,
    },
    orderBy: { createdAt: 'desc' },
    take: 3,
    select: { id: true, name: true, mimeType: true },
  });
type HomeFile = Awaited<ReturnType<typeof latestFiles>>[number];

export type TenantRepair = {
  id: string;
  title: string;
  status: 'NEW' | 'ASSIGNED' | 'IN_PROGRESS';
  bookedFor: Date | null;
};

export type TenantHomeView = {
  leaseId: string;
  manager: Contact;
  term: LeaseSpan;
  /** Since or from when it goes from month to month; null where it ends. */
  monthlyFrom: Date | null;
  /** What a month costs, with everything that is charged with the rent. */
  rentCents: number;
  /** What they pay later: under this lease, or their next one on the same home once it is signed. */
  next: Price | null;
  notice: LeaseNotice;
  /** Until the next lease is set up, or they move out. */
  offer: OfferedLease | null;
  pay: TenantPayView;
  repairs: {
    open: TenantRepair[];
    /** There are some, open or not. */
    any: boolean;
    /** They live there now, so they can report one. */
    report: boolean;
  };
  files: HomeFile[];
};

export async function loadTenantHome(
  scope: TenantScope,
  now: Date = new Date(),
  client: Client = db,
): Promise<TenantHomeView | null> {
  const { organizationId, tenantId } = requireTenantScope(scope);
  const lease = await findTenantLeaseForPortal(scope, { client, now });
  if (!lease) return null;
  const leases = await tenantLeases(scope, lease.unitId, client);
  const next = nextStart(lease);
  const open = !next && !lease.moveOutDate;
  const [pay, manager, offers, repairs, files] = await Promise.all([
    loadTenantPayView(organizationId, tenantId, now, client),
    managerContact(organizationId, client),
    offersOn(organizationId, open ? [lease.id] : [], client),
    client.maintenanceRequest.findMany({
      where: repairsOf(scope, lease, leases),
      orderBy: { createdAt: 'desc' },
      select: { id: true, title: true, status: true, bookedFor: true },
    }),
    latestFiles(client, organizationId, lease.id),
  ]);
  if (!pay) return null;
  const offer = offers.get(lease.id);
  const term = spanOf(lease, now, next);
  const after = leases.find(({ id }) => id === leaseAfter(lease)?.id);
  const rent = rentSchedule(lease);
  const whole = wholeRent(rent, now);
  return {
    leaseId: lease.id,
    manager,
    term,
    monthlyFrom: term.monthly ?? (open && goesOn(lease) ? nextLeaseStart(lease.endDate) : null),
    rentCents: whole.cents,
    next:
      whole.next ??
      (after
        ? { cents: rentOn(rentTerms(after), after.startDate), from: after.startDate, until: null }
        : null),
    notice: leaseNotice({ ...lease, followed: Boolean(next) }, now),
    offer: offer ? offeredTo(lease, rent, offer, now) : null,
    pay,
    repairs: {
      open: repairs.flatMap(({ status, ...repair }) =>
        status === 'DONE' || status === 'CANCELLED' ? [] : [{ ...repair, status }],
      ),
      any: repairs.length > 0,
      report: livesThere(lease, tenantId, now),
    },
    files,
  };
}

/** What is charged with the rent goes on with the new lease. */
function offeredTo(
  lease: Parameters<typeof startAfter>[0] & Parameters<typeof withoutRenewal>[0],
  rent: RentSchedule,
  offer: Offer,
  now: Date,
): OfferedLease {
  const starts = startAfter(lease, new Date(offer.sent));
  return {
    id: offer.id,
    rentCents: offer.rentCents,
    nowCents: rentToday(rent, now).rentCents,
    extras: extrasOn(rent, starts).map(({ name, cents }) => ({ name, cents })),
    from: starts.toISOString().slice(0, 10),
    until: offer.until,
    otherwise: withoutRenewal(lease),
    answer: offer.answer,
    answered: offer.answered,
  };
}

/** Whether it is their lease that runs on its home today: the same rule as when a repair is sent. */
function livesThere(
  lease: NonNullable<Awaited<ReturnType<typeof findTenantLeaseForPortal>>>,
  tenantId: string,
  now: Date,
): boolean {
  const active = lease.unit.leases.filter(({ status }) => status === 'ACTIVE');
  const running = runningLease(
    active.map((other) => ({ ...other, unitId: lease.unitId })),
    now,
  );
  return Boolean(running?.tenants.some((tenant) => tenant.tenantId === tenantId));
}

export type FormerHomeView = Pick<TenantHomeView, 'leaseId' | 'term' | 'pay' | 'files'>;

/** For somebody who moved out: what is left to pay, and the lease their papers are with. */
export async function loadFormerHome(
  scope: TenantScope,
  now: Date = new Date(),
  client: Client = db,
): Promise<FormerHomeView | null> {
  const { organizationId, tenantId } = requireTenantScope(scope);
  const [lease, pay] = await Promise.all([
    findTenantLeaseForPortal(scope, { client, now, orLast: true }),
    loadTenantPayView(organizationId, tenantId, now, client),
  ]);
  if (!lease || !pay) return null;
  return {
    leaseId: lease.id,
    term: spanOf(lease, now, nextStart(lease)),
    pay,
    files: await latestFiles(client, organizationId, lease.id),
  };
}

export type PortalDocument = {
  id: string;
  name: string;
  kind: StoredDocument['kind'];
  mimeType: string;
  sizeBytes: number;
  createdAt: Date;
  previewUrl: string;
  downloadUrl: string;
};

export type UnitPhoto = { id: string; caption: string | null; name: string; url: string };

export type TenantLeaseView = {
  leaseId: string;
  tenantName: string;
  premises: string;
  manager: Contact;
  status: 'DRAFT' | 'ACTIVE' | 'ENDED' | 'TERMINATED';
  /** They moved out; the term is then how long they stayed. */
  over: boolean;
  term: LeaseSpan;
  monthlyRentCents: number;
  depositCents: number;
  rentDueDay: number;
  /** What is planned to change about the rent. */
  rentChanges: RentChange[];
  /** What is charged with it, or taken off it. */
  extras: ExtraView[];
  lateFeeCents: number;
  graceDays: number;
  /** What it said when they signed it, where that was another thing. */
  whenSigned: WhenSigned;
  occupants: string[];
  coTenants: string[];
  notice: LeaseNotice;
  documents: PortalDocument[];
  photos: UnitPhoto[];
};

const cents = (value: { toString(): string }) => Math.round(Number(value.toString()) * 100);

function toPortalDocument(doc: StoredDocument): PortalDocument {
  return {
    id: doc.id,
    name: doc.name,
    kind: doc.kind,
    mimeType: doc.mimeType,
    sizeBytes: doc.sizeBytes,
    createdAt: doc.createdAt,
    previewUrl: `/api/files/${doc.id}/preview`,
    downloadUrl: `/api/files/${doc.id}/download`,
  };
}

/**
 * Lists the files attached to the tenant's own lease through the storage layer, which applies
 * the lease access policy again. A lease the tenant is not on is refused with a 403 from
 * storage and never reaches the listing.
 */
export async function listTenantLeaseDocuments(
  scope: TenantScope,
  leaseId: string,
  files: Pick<FileService, 'list'>,
): Promise<PortalDocument[]> {
  requireTenantScope(scope);
  const docs = await files.list(
    {
      subjectId: scope.subjectId,
      organizationId: scope.organizationId,
      role: scope.role,
      tenantId: scope.tenantId,
    },
    {
      kind: 'lease',
      id: leaseId,
    },
  );
  return docs.filter((doc) => !NOT_FILES.includes(doc.kind)).map(toPortalDocument);
}

export async function loadTenantLease(
  scope: TenantScope,
  options: {
    now?: Date;
    client?: Client;
    files?: Pick<FileService, 'list'>;
    leaseId?: string;
  } = {},
): Promise<TenantLeaseView | null> {
  const { organizationId, tenantId } = requireTenantScope(scope);
  const client = options.client ?? db;
  const now = options.now ?? new Date();
  const lease = await findTenantLeaseForPortal(scope, {
    client,
    now,
    leaseId: options.leaseId,
    orLast: true,
  });
  if (!lease) return null;
  // The home belongs to whoever lives there now; the lease and its papers stay theirs.
  const isLeftOut =
    lease.status === 'ACTIVE' && isTakenOver(lease, now) && !livesThere(lease, tenantId, now);
  const over = isLeftOut || lease.status === 'ENDED' || lease.status === 'TERMINATED';
  const next = nextStart(lease);
  const files =
    options.files ?? (await (await import('@/lib/storage/service')).createPrismaFileService());
  const [manager, documents, signed, photoRows] = await Promise.all([
    managerContact(organizationId, client),
    listTenantLeaseDocuments(scope, lease.id, files),
    lease.eSignStatus === 'SIGNED'
      ? client.leaseAgreement.findFirst({
          where: { organizationId, leaseId: lease.id, signedAt: { not: null }, supersededAt: null },
          orderBy: { version: 'desc' },
          select: { snapshot: true },
        })
      : null,
    over
      ? []
      : client.document.findMany({
          where: galleryOf(organizationId, { kind: 'unit', id: lease.unitId }),
          orderBy: [
            { isCover: 'desc' },
            { sortOrder: { sort: 'asc', nulls: 'last' } },
            { createdAt: 'asc' },
          ],
        }),
  ]);
  const me = lease.tenants.find((t) => t.tenantId === tenantId)?.tenant;
  const schedule = rentSchedule(lease);
  const rent = { ...rentToday(schedule, now), extras: extraViews(schedule, [], now) };
  return {
    leaseId: lease.id,
    tenantName: me?.name ?? 'Tenant',
    premises: homeName(lease.unit),
    manager,
    status: isLeftOut ? 'ENDED' : lease.status,
    over,
    term: spanOf(lease, now, next),
    monthlyRentCents: rent.rentCents,
    depositCents: cents(lease.deposit),
    rentDueDay: rent.dueDay,
    rentChanges: comingRent(schedule, now),
    extras: listed(rent.extras),
    lateFeeCents: cents(lease.lateFee),
    graceDays: lease.graceDays,
    whenSigned: signed ? signedTerms(signed.snapshot, lease, rent, now) : {},
    occupants: parseOccupants(lease.occupants),
    coTenants: lease.tenants.filter((t) => t.tenantId !== tenantId).map((t) => t.tenant.name),
    notice: over ? null : leaseNotice({ ...lease, followed: Boolean(next) }, now),
    documents,
    photos: photoRows.map((p) => ({
      id: p.id,
      caption: p.caption,
      name: p.name,
      url: `/lease/photos/${p.id}`,
    })),
  };
}

/**
 * Reads one photo of the office's for the tenant. It must show the home of a lease the tenant is on
 * (checked through the lease access policy), or a repair of theirs; anything else is refused.
 */
export async function readTenantUnitPhoto(
  scope: TenantScope,
  photoId: string,
  storage: Pick<StorageAdapter, 'get'>,
  client: Client = db,
): Promise<{ document: StoredDocument; body: Uint8Array }> {
  const { organizationId } = requireTenantScope(scope);
  const row = await client.document.findFirst({
    where: {
      ...{ id: photoId, organizationId, kind: 'PHOTO' },
      OR: [{ unitId: { not: null } }, { maintenancePhoto: { isNot: null }, leaseId: null }],
    },
    include: { maintenancePhoto: { select: { maintenanceRequestId: true } } },
  });
  if (!row) throw notFoundError('File not found');
  const { maintenancePhoto, ...document } = row;
  const lease = await findTenantLeaseForPortal(scope, { client });
  if (!lease) throw forbiddenError();
  if (maintenancePhoto) {
    const leases = await tenantLeases(scope, lease.unitId, client);
    const { maintenanceRequestId: id } = maintenancePhoto;
    const repair = await client.maintenanceRequest.findFirst({
      where: { AND: [{ id }, repairsOf(scope, lease, leases)] },
      select: { id: true },
    });
    if (!repair) throw forbiddenError();
  } else if (lease.unitId !== document.unitId) throw forbiddenError();
  const object = await storage.get(document.storageKey);
  if (!object) throw notFoundError('File content not found');
  return {
    document: { ...document, sizeBytes: Number(document.sizeBytes) },
    body: object.body,
  };
}
