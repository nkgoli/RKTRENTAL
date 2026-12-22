import type { Prisma, PrismaClient } from '@prisma/client';
import { buildLeaseAccessWhere } from '@/lib/auth/policy';
import type { AuthSession } from '@/lib/auth/session';
import { db } from '@/lib/db/client';
import { continuesAfterEnd, isMonthToMonth } from '@/lib/lease-create/lease-terms';
import { currentLease, hasEnded, isFormerLease, lastDay } from '@/lib/leases/current';
import { unitLabel } from '@/lib/properties/format';
import type { FileService } from '@/lib/storage/service';
import {
  forbiddenError,
  notFoundError,
  type StorageAdapter,
  type StoredDocument,
} from '@/lib/storage/types';
import { loadTenantPayView, type TenantPayView } from '@/lib/tenant-pay';
import {
  buildActivity,
  leaseNotice,
  parseOccupants,
  type ActivityItem,
  type LeaseNotice,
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
    },
  },
  tenants: { include: { tenant: true }, orderBy: { isPrimary: 'desc' as const } },
  draft: { select: { data: true } },
};

/**
 * The tenant's lease. With a `leaseId` the lookup uses the shared access policy, so a lease
 * of another tenant (or another organization) resolves to null exactly like a missing one.
 * Without one, the tenant's own current lease is chosen first and then re-read through the
 * same policy, so there is a single place that decides who can see a lease. A renewed lease has
 * its renewal beside it: the one that runs today is the current one. Somebody who moved out has none;
 * `orLast` gives them the last one they had, for their own papers and never for the home itself.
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
      select: { id: true, status: true, startDate: true, endDate: true, moveOutDate: true },
    });
    const [last] = own
      .filter((lease) => isFormerLease(lease, now))
      .sort((a, b) => lastDay(b).getTime() - lastDay(a).getTime());
    leaseId = (
      currentLease(
        own.filter(({ status }) => status === 'ACTIVE'),
        now,
      ) ?? last
    )?.id;
  }
  if (!leaseId) return null;
  const where = buildLeaseAccessWhere(scope, leaseId);
  if (!where) return null;
  return client.lease.findFirst({ where, include: leaseInclude });
}

type PortalLease = NonNullable<Awaited<ReturnType<typeof findTenantLeaseForPortal>>>;

/** How the lease stands today: renewed or let again, and whether it runs month to month by now. */
async function standing(client: Client, lease: PortalLease, now: Date) {
  const followed =
    (await client.lease.count({
      where: {
        organizationId: lease.organizationId,
        unitId: lease.unitId,
        status: 'ACTIVE',
        startDate: { gt: lease.startDate },
      },
    })) > 0;
  return {
    followed,
    monthToMonth:
      isMonthToMonth(lease) || (continuesAfterEnd(lease) && !followed && hasEnded(lease, now)),
  };
}

/** The tenant's leases of one home. What came before a renewal is still theirs to see. */
export async function tenantLeases(scope: TenantScope, unitId: string, client: Client = db) {
  const { organizationId, tenantId } = requireTenantScope(scope);
  return client.lease.findMany({
    where: { organizationId, unitId, tenants: { some: { tenantId, organizationId } } },
    select: { id: true, status: true, startDate: true, endDate: true, moveOutDate: true },
  });
}

/**
 * The repairs of a tenancy: the tenant's own requests, and anything raised on the home during their
 * leases, renewed ones too. What another tenant asked for is not theirs to see, even while it is open.
 */
export function repairsOf(
  scope: TenantScope,
  lease: { unitId: string; startDate: Date },
  leases: Awaited<ReturnType<typeof tenantLeases>>,
): Prisma.MaintenanceRequestWhereInput {
  const { organizationId, tenantId } = requireTenantScope(scope);
  return {
    organizationId,
    unitId: lease.unitId,
    OR: [
      { tenantId },
      { createdAt: { gte: lease.startDate } },
      ...leases.map((own) => {
        const after = new Date(lastDay(own));
        after.setUTCDate(after.getUTCDate() + 1);
        return { createdAt: { gte: own.startDate, lt: after } };
      }),
    ],
  };
}

async function managerContact(client: Client, organizationId: string) {
  const manager = await client.user.findFirst({
    where: { organizationId, role: 'MANAGER' },
    orderBy: { createdAt: 'asc' },
    select: { name: true, email: true },
  });
  return { name: manager?.name ?? 'your property manager', email: manager?.email ?? null };
}

export type TenantRepair = {
  id: string;
  title: string;
  description: string | null;
  status: 'NEW' | 'ASSIGNED' | 'IN_PROGRESS' | 'DONE' | 'CANCELLED';
  vendorName: string | null;
  createdAt: Date;
  photos: Array<{ id: string; src: string; alt: string }>;
};

export type TenantHomeView = {
  tenantName: string;
  leaseId: string;
  premises: string;
  property: { id: string; units: number };
  managerName: string;
  managerEmail?: string | null;
  term: { start: Date; end: Date; monthToMonth: boolean };
  pay: TenantPayView;
  activity: ActivityItem[];
  notice: LeaseNotice;
  openRepair: TenantRepair | null;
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
  const [{ followed, monthToMonth }, pay, manager, repair] = await Promise.all([
    standing(client, lease, now),
    loadTenantPayView(organizationId, tenantId, now, client),
    managerContact(client, organizationId),
    client.maintenanceRequest.findFirst({
      where: {
        ...repairsOf(scope, lease, leases),
        status: { in: ['NEW', 'ASSIGNED', 'IN_PROGRESS'] },
      },
      orderBy: { createdAt: 'desc' },
      include: {
        photos: {
          include: { document: { select: { id: true, name: true, leaseId: true } } },
          orderBy: { createdAt: 'asc' },
        },
      },
    }),
  ]);
  if (!pay) return null;
  const tenant = lease.tenants.find((t) => t.tenantId === tenantId)?.tenant;
  return {
    tenantName: tenant?.name ?? pay.tenantName,
    leaseId: lease.id,
    premises: unitLabel(lease.unit.property, lease.unit),
    property: { id: lease.unit.property.id, units: lease.unit.property._count.units },
    managerName: manager.name,
    managerEmail: manager.email,
    term: { start: lease.startDate, end: lease.endDate, monthToMonth },
    pay,
    activity: buildActivity(pay.receipts),
    notice: leaseNotice({ ...lease, monthToMonth, followed }, manager.name, now),
    openRepair: repair
      ? {
          id: repair.id,
          title: repair.title,
          description: repair.description,
          status: repair.status,
          vendorName: repair.vendorName,
          createdAt: repair.createdAt,
          photos: repair.photos.flatMap(({ id, document }) =>
            document && (!document.leaseId || leases.some((own) => own.id === document.leaseId))
              ? [
                  {
                    id,
                    src: document.leaseId
                      ? `/api/files/${document.id}/preview`
                      : `/lease/photos/${document.id}`,
                    alt: `${repair.title} photo: ${document.name}`,
                  },
                ]
              : [],
          ),
        }
      : null,
  };
}

export type FormerHomeView = {
  leaseId: string;
  premises: string;
  property: { id: string; units: number };
  pay: TenantPayView;
};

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
  const { property } = lease.unit;
  return {
    leaseId: lease.id,
    premises: unitLabel(property, lease.unit),
    property: { id: property.id, units: property._count.units },
    pay,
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
  propertyName: string;
  managerName: string;
  status: 'DRAFT' | 'ACTIVE' | 'ENDED' | 'TERMINATED';
  /** They moved out; the term is then how long they stayed. */
  over: boolean;
  term: { start: Date; end: Date; monthToMonth: boolean };
  monthlyRentCents: number;
  depositCents: number;
  rentDueDay: number;
  autopayOn: boolean;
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
  return docs.filter((doc) => doc.kind !== 'PHOTO' && doc.kind !== 'ID').map(toPortalDocument);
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
  const over = lease.status === 'ENDED' || lease.status === 'TERMINATED';
  const files =
    options.files ?? (await (await import('@/lib/storage/service')).createPrismaFileService());
  const [{ followed, monthToMonth }, manager, autopay, documents, photoRows] = await Promise.all([
    standing(client, lease, now),
    managerContact(client, organizationId),
    client.autopaySetting.findUnique({
      where: { leaseId_tenantId: { leaseId: lease.id, tenantId } },
    }),
    listTenantLeaseDocuments(scope, lease.id, files),
    over
      ? []
      : client.document.findMany({
          where: { organizationId, unitId: lease.unitId, kind: 'PHOTO' },
          orderBy: [
            { isCover: 'desc' },
            { sortOrder: { sort: 'asc', nulls: 'last' } },
            { createdAt: 'asc' },
          ],
        }),
  ]);
  const me = lease.tenants.find((t) => t.tenantId === tenantId)?.tenant;
  return {
    leaseId: lease.id,
    tenantName: me?.name ?? 'Tenant',
    premises: unitLabel(lease.unit.property, lease.unit),
    propertyName: lease.unit.property.name,
    managerName: manager.name,
    status: lease.status,
    over,
    term: over
      ? { start: lease.startDate, end: lastDay(lease), monthToMonth: false }
      : { start: lease.startDate, end: lease.endDate, monthToMonth },
    monthlyRentCents: cents(lease.monthlyRent),
    depositCents: cents(lease.deposit),
    rentDueDay: lease.rentDueDay,
    autopayOn: autopay?.enabled ?? false,
    occupants: parseOccupants(lease.occupants),
    coTenants: lease.tenants.filter((t) => t.tenantId !== tenantId).map((t) => t.tenant.name),
    notice: over ? null : leaseNotice({ ...lease, monthToMonth, followed }, manager.name, now),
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
 * Reads one unit photo for the tenant's lease. The photo must belong to the unit of a lease
 * the tenant is on (checked through the lease access policy); anything else is refused.
 */
export async function readTenantUnitPhoto(
  scope: TenantScope,
  photoId: string,
  storage: Pick<StorageAdapter, 'get'>,
  client: Client = db,
): Promise<{ document: StoredDocument; body: Uint8Array }> {
  const { organizationId } = requireTenantScope(scope);
  const row = await client.document.findFirst({
    where: { id: photoId, organizationId, kind: 'PHOTO', unitId: { not: null } },
  });
  if (!row || !row.unitId) throw notFoundError('File not found');
  const lease = await findTenantLeaseForPortal(scope, { client });
  if (!lease || lease.unitId !== row.unitId) throw forbiddenError();
  const object = await storage.get(row.storageKey);
  if (!object) throw notFoundError('File content not found');
  return {
    document: { ...row, sizeBytes: Number(row.sizeBytes) },
    body: object.body,
  };
}
