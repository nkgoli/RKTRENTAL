import {
  MaintenancePriority,
  type MaintenanceStatus,
  type Prisma,
  type PrismaClient,
} from '@prisma/client';
import {
  MAINTENANCE_PAGE_SIZE,
  RECENT_DONE_DAYS,
  usesRecentWindow,
  type MaintenanceListQuery,
} from './query';
import { db } from '@/lib/db/client';
import { activeLeases, currentLease, isTakenOver, runningLease } from '@/lib/leases/current';
import { directScopeWhere, type ScopeFilter } from '@/lib/workspace/scope';
import { may } from '@/lib/auth/areas';
import type { AuthSession } from '@/lib/auth/session';
import { actorFromSession } from '@/lib/storage/http';
import { withReferences } from '@/lib/storage/change';
import { createPrismaFileService } from '@/lib/storage/service';
import { MAX_FILE_BYTES, type FileTarget } from '@/lib/storage/types';
import { residences } from './concerns';
import { MaintenanceError } from './error';
import { HEARD_OF, keepEvents, whatHappened } from './history';
import { assertResident, placeOf } from './places';
import { reportedAt, type Reported } from './reported';
import { vendorNamed, vendorTyped } from './vendors';
import type { Where } from './where';

export { MaintenanceError };

export const assertRepairer = (session: AuthSession): void => {
  if (!may(session, 'REPAIRS') && session.role !== 'OWNER')
    throw new MaintenanceError('Manager access required');
};

function text(typed: string, field: 'title' | 'description' | 'comment', max: number): string {
  const trimmed = typed.trim();
  if (trimmed.length > max)
    throw new MaintenanceError(`Use up to ${max.toLocaleString('en-US')} characters.`, field);
  return trimmed;
}
function required(typed: string, field: 'title' | 'comment', max: number): string {
  const words = text(typed, field, max);
  if (!words) throw new MaintenanceError(`Enter a ${field}.`, field);
  return words;
}
export const commentText = (typed: string): string => required(typed, 'comment', 2000);

type Words = { title: string; description?: string; priority?: string };

/** What is broken, in words that can be kept. */
export function wordsOf({ title, description = '', priority = 'NORMAL' }: Words) {
  const level = Object.values(MaintenancePriority).find((one) => one === priority);
  if (!level) throw new MaintenanceError('Choose a priority.', 'priority');
  return {
    title: required(title, 'title', 160),
    description: text(description, 'description', 3000) || null,
    priority: level,
  };
}

/** What a list and the repair's own page both show. */
const repairSelect = {
  id: true,
  title: true,
  description: true,
  priority: true,
  status: true,
  createdAt: true,
  completedAt: true,
  propertyId: true,
  vendorId: true,
  vendorName: true,
  property: { select: { id: true, name: true } },
  unit: { select: { id: true, number: true, isImplicit: true } },
} satisfies Prisma.MaintenanceRequestSelect;

const boardSelect = {
  ...repairSelect,
  vendor: { select: { name: true } },
  _count: { select: { photos: { where: { documentId: { not: null } } } } },
} satisfies Prisma.MaintenanceRequestSelect;

export type MaintenanceBoardRequest = Prisma.MaintenanceRequestGetPayload<{
  select: typeof boardSelect;
}>;

function listWhere(
  organizationId: string,
  scope: ScopeFilter,
  query: MaintenanceListQuery,
  now: Date,
): Prisma.MaintenanceRequestWhereInput {
  const where: Prisma.MaintenanceRequestWhereInput = {
    organizationId,
    ...directScopeWhere(scope),
  };
  if (query.status) where.status = query.status;
  if (query.from || query.to) {
    where.createdAt = {
      ...(query.from ? { gte: new Date(`${query.from}T00:00:00.000Z`) } : {}),
      ...(query.to ? { lt: new Date(Date.parse(`${query.to}T00:00:00.000Z`) + 86_400_000) } : {}),
    };
  }
  if (usesRecentWindow(query)) {
    const cutoff = new Date(now.getTime() - RECENT_DONE_DAYS * 86_400_000);
    where.OR = [
      { status: { in: ['NEW', 'ASSIGNED', 'IN_PROGRESS'] } },
      {
        status: 'DONE',
        OR: [{ completedAt: { gte: cutoff } }, { completedAt: null, createdAt: { gte: cutoff } }],
      },
      { status: 'CANCELLED', createdAt: { gte: cutoff } },
    ];
  }
  return where;
}

/** One page of requests plus board-wide counts; every relation is loaded with one batched query. */
export async function listMaintenancePage(
  organizationId: string,
  scope: ScopeFilter = {},
  query: MaintenanceListQuery = { allHistory: false, page: 1 },
  now = new Date(),
) {
  const where = listWhere(organizationId, scope, query, now);
  const base = { organizationId, ...directScopeWhere(scope) };
  const open = {
    ...base,
    status: { in: ['NEW', 'ASSIGNED', 'IN_PROGRESS'] as MaintenanceStatus[] },
  };
  const weekAgo = new Date(now.getTime() - 7 * 86_400_000);
  const [
    total,
    statusCounts,
    openCount,
    urgentCount,
    firstUrgent,
    openProperties,
    completedThisWeek,
  ] = await Promise.all([
    db.maintenanceRequest.count({ where }),
    db.maintenanceRequest.groupBy({ by: ['status'], where, _count: { _all: true } }),
    db.maintenanceRequest.count({ where: open }),
    db.maintenanceRequest.count({ where: { ...open, priority: 'URGENT' } }),
    db.maintenanceRequest.findFirst({
      where: { ...open, priority: 'URGENT' },
      select: { title: true, property: { select: { name: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    }),
    db.maintenanceRequest.groupBy({ by: ['propertyId'], where: open }),
    db.maintenanceRequest.count({
      where: { ...base, status: 'DONE', completedAt: { gte: weekAgo } },
    }),
  ]);
  const pageCount = Math.max(1, Math.ceil(total / MAINTENANCE_PAGE_SIZE));
  const page = Math.min(query.page, pageCount);
  const requests = await db.maintenanceRequest.findMany({
    where,
    select: boardSelect,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    skip: (page - 1) * MAINTENANCE_PAGE_SIZE,
    take: MAINTENANCE_PAGE_SIZE,
  });
  const isEmpty = total === 0 && (await db.maintenanceRequest.count({ where: base })) === 0;
  return {
    requests,
    isEmpty,
    total,
    page,
    pageCount,
    statusCounts: Object.fromEntries(
      statusCounts.map((row) => [row.status, row._count._all]),
    ) as Partial<Record<MaintenanceStatus, number>>,
    summary: {
      open: openCount,
      urgent: urgentCount,
      firstUrgent,
      openProperties: openProperties.length,
      completedThisWeek,
    },
  };
}

/** What a tenant has reported, in the app or to the manager; the latest first. */
export const listTenantRequests = (organizationId: string, tenantId: string, take: number) =>
  db.maintenanceRequest.findMany({
    where: { organizationId, tenantId },
    select: {
      id: true,
      title: true,
      status: true,
      createdAt: true,
      propertyId: true,
      unitId: true,
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take,
  });

/** Everybody who can do one, and how to reach them. */
export const listVendors = (organizationId: string) =>
  db.vendor.findMany({
    where: { organizationId },
    select: { id: true, name: true, trade: true, phone: true, email: true },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  });

export type CreateMaintenanceInput = {
  unitId: string;
  title: string;
  description?: string;
  priority?: string;
};

/** A portal can show historical records. New repairs need a lease on this unit that runs today. */
export async function currentRepairLease(session: AuthSession, unitId: string, client = db) {
  if (session.role !== 'TENANT' || !session.tenantId)
    throw new MaintenanceError('Tenant access required');
  const { organizationId, tenantId } = session;
  const lease = runningLease(
    await client.lease.findMany({
      where: { organizationId, unitId, status: 'ACTIVE' },
      select: {
        unitId: true,
        startDate: true,
        endDate: true,
        term: true,
        unit: { select: { propertyId: true } },
        tenants: { where: { tenantId, organizationId }, select: { tenantId: true } },
      },
    }),
  );
  return lease?.tenants.length ? { unit: lease.unit } : null;
}

/** Always recheck eligibility on submit, even if the form was available when rendered. */
export async function createRequestAsTenant(session: AuthSession, input: CreateMaintenanceInput) {
  const { unitId } = input;
  const lease = await currentRepairLease(session, unitId);
  if (!lease || !session.tenantId) throw new MaintenanceError('Unit is not on your active lease');
  const { propertyId } = lease.unit;
  return createRequestRecord(session, wordsOf(input), { propertyId, unitId }, session.tenantId);
}

export async function createRequestAsManager(
  session: AuthSession,
  {
    at,
    vendor,
    tenantId,
    reportedOn,
    ...input
  }: Words & Reported & { at: Where | null; /** Who does it, by name. */ vendor?: string },
  { client = db, now = new Date() } = {},
) {
  assertRepairer(session);
  const { organizationId, zone } = session;
  const words = wordsOf(input);
  const place = await placeOf(client, organizationId, at);
  if (tenantId) await assertResident(client, organizationId, place, tenantId);
  const createdAt = reportedOn === undefined ? undefined : reportedAt(reportedOn, now, zone);
  if (typeof createdAt === 'string') throw new MaintenanceError(createdAt, 'reportedOn');
  return createRequestRecord(session, words, place, tenantId || null, {
    ...{ client, now, createdAt },
    vendor: vendorTyped(vendor ?? ''),
  });
}

async function createRequestRecord(
  { organizationId, subjectId }: AuthSession,
  words: ReturnType<typeof wordsOf>,
  { propertyId, unitId }: { propertyId: string; unitId: string | null },
  tenantId: string | null,
  {
    client = db,
    now = new Date(),
    createdAt = now,
    vendor,
  }: { client?: PrismaClient; now?: Date; createdAt?: Date; vendor?: string } = {},
) {
  return client.$transaction(async (tx) => {
    const by = vendor ? await vendorNamed(tx, organizationId, vendor) : null;
    const status = by ? 'ASSIGNED' : 'NEW';
    const vendorName = by?.name ?? null;
    const request = await tx.maintenanceRequest.create({
      data: {
        ...words,
        ...{ organizationId, propertyId, unitId, tenantId, status, createdAt },
        ...{ vendorId: by?.id, vendorName },
      },
    });
    // Its first event says when and by whom it was entered, whatever day it was reported.
    await keepEvents(
      tx,
      { organizationId, maintenanceRequestId: request.id, actorId: subjectId },
      [{ kind: 'CREATED' }, ...whatHappened(HEARD_OF, { ...HEARD_OF, status, vendorName })],
      now,
    );
    return request;
  });
}

async function ownedRequest(session: AuthSession, requestId: string) {
  const request = await db.maintenanceRequest.findFirst({
    where: { id: requestId, organizationId: session.organizationId },
  });
  if (!request) throw new MaintenanceError('Repair not found');
  if (session.role === 'TENANT' && (!session.tenantId || request.tenantId !== session.tenantId))
    throw new MaintenanceError('Repair not found');
  if (!['TENANT', 'OWNER'].includes(session.role) && !may(session, 'REPAIRS'))
    throw new MaintenanceError('Access denied');
  return request;
}

export async function addRequestComment(session: AuthSession, requestId: string, body: string) {
  const request = await ownedRequest(session, requestId);
  return db.maintenanceEvent.create({
    data: {
      organizationId: session.organizationId,
      maintenanceRequestId: request.id,
      actorId: session.subjectId,
      kind: 'COMMENT',
      body: commentText(body),
    },
  });
}

/** The lease a tenant's photo hangs on: that of the home it shows, or else theirs in the building. */
async function ownLease(
  { organizationId, tenantId }: AuthSession,
  { unitId, propertyId }: { unitId: string | null; propertyId: string },
): Promise<string> {
  const own = await db.lease.findMany({
    where: {
      ...{ organizationId, status: 'ACTIVE', unit: { propertyId } },
      tenants: { some: { tenantId, organizationId } },
    },
    select: {
      ...{ id: true, unitId: true, startDate: true, endDate: true, term: true },
      unit: { select: { leases: activeLeases } },
    },
  });
  const theirs = own.filter((one) => !isTakenOver(one));
  const there = theirs.filter((one) => one.unitId === unitId);
  const lease = currentLease(there.length ? there : theirs);
  if (!lease) throw new MaintenanceError('No active lease for this repair');
  return lease.id;
}

/** FileService performs type, size and target access validation before we link its Document. */
export async function addRequestPhoto(session: AuthSession, requestId: string, file: File) {
  const request = await ownedRequest(session, requestId);
  if (!file.type.startsWith('image/')) throw new MaintenanceError('Choose an image file');
  if (file.size > MAX_FILE_BYTES) throw new MaintenanceError('Photo exceeds the 25 MB limit');
  const target: FileTarget =
    session.role === 'TENANT'
      ? { kind: 'lease', id: await ownLease(session, request) }
      : request.unitId
        ? { kind: 'unit', id: request.unitId }
        : { kind: 'property', id: request.propertyId };
  const document = await (
    await createPrismaFileService()
  ).upload(actorFromSession(session), {
    target,
    fileName: file.name,
    mimeType: file.type,
    kind: 'PHOTO',
    body: new Uint8Array(await file.arrayBuffer()),
  });
  return db.maintenancePhoto.create({
    data: {
      organizationId: session.organizationId,
      maintenanceRequestId: request.id,
      documentId: document.id,
      storageKey: document.storageKey,
      sizeBytes: BigInt(document.sizeBytes),
      mimeType: document.mimeType,
    },
  });
}

/** All there is to one repair, for its own page. */
export async function getMaintenanceEditor(
  organizationId: string,
  id: string,
  client: PrismaClient = db,
) {
  return client.maintenanceRequest.findFirst({
    where: { id, organizationId },
    select: {
      ...repairSelect,
      updatedAt: true,
      bookedFor: true,
      tenantId: true,
      tenant: { select: { id: true, name: true, ...residences } },
      vendor: { select: { id: true, name: true, trade: true, phone: true, email: true } },
      photos: {
        select: { createdAt: true, document: { include: withReferences } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      },
      events: {
        select: {
          id: true,
          kind: true,
          body: true,
          fromStatus: true,
          toStatus: true,
          createdAt: true,
          editedAt: true,
          actor: { select: { id: true, name: true, role: true } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      },
    },
  });
}
