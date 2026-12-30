import type { PrismaClient } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import { createFileAccess } from '../../src/lib/storage/access';
import { FileService } from '../../src/lib/storage/service';
import {
  canPreview,
  leaseNotice,
  listTenantLeaseDocuments,
  loadTenantLease,
  managerContact,
  parseOccupants,
  readTenantUnitPhoto,
  repairState,
  TenantPortalAccessError,
  findTenantLeaseForPortal,
  tenantLeases,
  withoutRenewal,
  type TenantScope,
} from '../../src/lib/tenant-portal';
import { memoryRepo, PDF, PNG } from '../storage/helpers';
import { company } from '../support/company';

const ORG = 'org-1';
const alex: TenantScope = {
  subjectId: 'u-alex',
  role: 'TENANT',
  organizationId: ORG,
  tenantId: 't-alex',
};
const blake: TenantScope = {
  subjectId: 'u-blake',
  role: 'TENANT',
  organizationId: ORG,
  tenantId: 't-blake',
};
const otherOrg: TenantScope = {
  subjectId: 'u-x',
  role: 'TENANT',
  organizationId: 'org-2',
  tenantId: 't-alex',
};
const manager: TenantScope = { subjectId: 'u-mgr', role: 'MANAGER', organizationId: ORG };

type LeaseRow = {
  id: string;
  organizationId: string;
  unitId: string;
  status: 'ACTIVE';
  startDate: Date;
  endDate: Date;
  term: 'FIXED';
  monthlyRent: string;
  rentDueDay?: number;
  rentSteps?: { from: string; rent: string; dueDay: number }[];
  rentExtras?: { id: string; name: string; amount: string; from?: string; until?: string }[];
  deposit: string;
  occupants: string | null;
  noticeGivenAt: Date | null;
  moveOutDate: Date | null;
  tenantIds: string[];
};

const leases: LeaseRow[] = [
  {
    id: 'lease-alex',
    organizationId: ORG,
    unitId: 'unit-4b',
    status: 'ACTIVE',
    startDate: new Date('2025-12-01T00:00:00Z'),
    endDate: new Date('2026-11-30T00:00:00Z'),
    term: 'FIXED',
    monthlyRent: '1850.00',
    deposit: '1850.00',
    occupants: 'Alex Rivera, Casey Rivera',
    noticeGivenAt: new Date('2026-10-01T00:00:00Z'),
    moveOutDate: new Date('2026-11-30T00:00:00Z'),
    tenantIds: ['t-alex'],
  },
  {
    id: 'lease-blake',
    organizationId: ORG,
    unitId: 'unit-2a',
    status: 'ACTIVE',
    startDate: new Date('2026-01-01T00:00:00Z'),
    endDate: new Date('2026-12-31T00:00:00Z'),
    term: 'FIXED',
    monthlyRent: '1500.00',
    deposit: '1500.00',
    occupants: null,
    noticeGivenAt: null,
    moveOutDate: null,
    tenantIds: ['t-blake'],
  },
];

const names: Record<string, string> = { 't-alex': 'Alex Rivera', 't-blake': 'Blake Chen' };

type Where = {
  id?: string;
  organizationId?: string;
  unitId?: string;
  status?: string | { not: string };
  startDate?: { gt: Date };
  tenants?: { some: { tenantId: string; organizationId: string } };
};

/** Just enough Prisma to evaluate the lease where-clauses the portal builds. */
function fakeClient(
  documents: Array<Record<string, unknown>> = [],
  rows = leases,
  signed: { snapshot: unknown } | null = null,
) {
  const matches = (lease: LeaseRow, where: Where) =>
    (where.id === undefined || lease.id === where.id) &&
    (where.organizationId === undefined || lease.organizationId === where.organizationId) &&
    (where.unitId === undefined || lease.unitId === where.unitId) &&
    (where.status === undefined ||
      (typeof where.status === 'string'
        ? lease.status === where.status
        : lease.status !== where.status.not)) &&
    (where.startDate === undefined || lease.startDate > where.startDate.gt) &&
    (where.tenants === undefined || lease.tenantIds.includes(where.tenants.some.tenantId));
  const hydrate = (lease: LeaseRow) => ({
    ...{ rentDueDay: 1, rentSteps: null, lateFee: '75', graceDays: 5, petDeposit: '0' },
    ...{ monthlyFrom: null, chargedFrom: null, eSignStatus: signed ? 'SIGNED' : 'NOT_SENT' },
    ...lease,
    unit: {
      number: lease.unitId === 'unit-4b' ? '4B' : '2A',
      isImplicit: false,
      property: { name: 'Maple Court' },
      leases: rows.filter((l) => l.unitId === lease.unitId),
    },
    formerTenants: [],
    tenants: lease.tenantIds.map((tenantId) => ({
      tenantId,
      isPrimary: true,
      joinedOn: null,
      tenant: { name: names[tenantId] },
    })),
  });
  return {
    lease: {
      findFirst: async ({ where }: { where: Where }) => {
        const found = rows.find((l) => matches(l, where));
        return found ? hydrate(found) : null;
      },
      findMany: async ({ where }: { where: Where }) =>
        rows.filter((l) => matches(l, where)).map(hydrate),
      count: async ({ where }: { where: Where }) => rows.filter((l) => matches(l, where)).length,
    },
    leaseAgreement: {
      findFirst: async ({ where }: { where: { organizationId: string; leaseId: string } }) =>
        where.organizationId === ORG && where.leaseId === 'lease-alex' ? signed : null,
    },
    organization: { findUniqueOrThrow: async () => company('Mills Homes') },
    user: {
      findMany: async () => [{ name: 'Jordan Mills', email: 'jordan@example.test', phone: null }],
    },
    document: {
      findFirst: async ({ where }: { where: { id: string; organizationId: string } }) =>
        documents.find((d) => d.id === where.id && d.organizationId === where.organizationId) ??
        null,
      findMany: async ({ where }: { where: { unitId: string } }) =>
        documents.filter((d) => d.unitId === where.unitId && d.kind === 'PHOTO'),
    },
  } as unknown as PrismaClient;
}

/** Real FileService + access rule; the lookup mirrors buildLeaseAccessWhere's tenant clause. */
function fileService() {
  const repo = memoryRepo();
  const access = createFileAccess({
    leaseExists: async ({ leaseId, organizationId, tenantId }) =>
      leases.some(
        (l) =>
          l.id === leaseId &&
          l.organizationId === organizationId &&
          (!tenantId || l.tenantIds.includes(tenantId)),
      ),
    signedFileExists: async () => false,
    propertyExists: async () => true,
    unitExists: async () => true,
    expenseExists: async () => true,
    conditionExists: async () => true,
    deductionExists: async () => true,
    messageExists: async () => true,
    ruleExists: async () => true,
  });
  const storage = new Map<string, Uint8Array>();
  const adapter = {
    driver: 'memory',
    put: async (key: string, body: Uint8Array) => void storage.set(key, body),
    get: async (key: string) => (storage.has(key) ? { body: storage.get(key)! } : null),
    delete: async () => undefined,
    getSignedUrl: async () => null,
  };
  return { service: new FileService(adapter, repo, access), repo, adapter };
}

describe('tenant lease lookup', () => {
  it("returns the tenant's own lease", async () => {
    const lease = await findTenantLeaseForPortal(alex, { client: fakeClient() });
    expect(lease?.id).toBe('lease-alex');
  });

  it('moves to the renewal on the day it starts', async () => {
    const renewal = {
      ...leases[0],
      id: 'renewal',
      startDate: new Date('2026-12-01T00:00:00Z'),
      endDate: new Date('2027-11-30T00:00:00Z'),
    };
    const client = fakeClient([], [renewal, ...leases]);
    const on = async (date: string) =>
      (await findTenantLeaseForPortal(alex, { client, now: new Date(date) }))?.id;
    expect(await on('2026-11-30T18:00:00Z')).toBe('lease-alex');
    expect(await on('2026-12-01T06:00:00Z')).toBe('renewal');
    // The lease before it is still theirs to read.
    const before = await findTenantLeaseForPortal(alex, { client, leaseId: 'lease-alex' });
    expect(before?.id).toBe('lease-alex');
    const theirs = await tenantLeases(alex, 'unit-4b', client);
    expect(theirs.map(({ id }) => id)).toEqual(['renewal', 'lease-alex']);
  });

  it("refuses another tenant's lease by id", async () => {
    const client = fakeClient();
    expect(await findTenantLeaseForPortal(alex, { leaseId: 'lease-blake', client })).toBeNull();
    expect(await findTenantLeaseForPortal(blake, { leaseId: 'lease-alex', client })).toBeNull();
  });

  it('refuses a lease from another organization', async () => {
    expect(
      await findTenantLeaseForPortal(otherOrg, { leaseId: 'lease-alex', client: fakeClient() }),
    ).toBeNull();
  });

  it('refuses managers and tenants without a tenant id', async () => {
    const client = fakeClient();
    await expect(findTenantLeaseForPortal(manager, { client })).rejects.toBeInstanceOf(
      TenantPortalAccessError,
    );
    await expect(
      findTenantLeaseForPortal({ ...alex, tenantId: undefined }, { client }),
    ).rejects.toBeInstanceOf(TenantPortalAccessError);
  });
});

describe('tenant lease documents', () => {
  it("lists only the tenant's own lease files and hides unit photos", async () => {
    const { service } = fileService();
    await service.upload(manager, {
      target: { kind: 'lease', id: 'lease-alex' },
      fileName: 'Signed lease.pdf',
      mimeType: 'application/pdf',
      kind: 'LEASE',
      body: PDF,
    });
    const docs = await listTenantLeaseDocuments(alex, 'lease-alex', service);
    expect(docs).toHaveLength(1);
    expect(docs[0]).toMatchObject({
      previewUrl: `/api/files/${docs[0]!.id}/preview`,
      downloadUrl: `/api/files/${docs[0]!.id}/download`,
    });
  });

  it("refuses to list another tenant's lease documents", async () => {
    const { service } = fileService();
    await expect(listTenantLeaseDocuments(alex, 'lease-blake', service)).rejects.toMatchObject({
      code: 'FORBIDDEN',
      status: 403,
    });
  });

  it("refuses to preview or download another tenant's document", async () => {
    const { service } = fileService();
    const blakeDoc = await service.upload(
      manager,
      {
        target: { kind: 'lease', id: 'lease-blake' },
        fileName: 'Blake lease.pdf',
        mimeType: 'application/pdf',
        kind: 'LEASE',
        body: PDF,
      },
    );
    await expect(service.download({ ...alex }, blakeDoc.id)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await expect(service.getDocument({ ...alex }, blakeDoc.id)).rejects.toMatchObject({
      status: 403,
    });
    // The owner still reads it.
    await expect(service.download({ ...blake }, blakeDoc.id)).resolves.toBeTruthy();
  });

  it('loadTenantLease returns only the signed-in tenant lease with its documents', async () => {
    const { service } = fileService();
    await service.upload(
      manager,
      {
        target: { kind: 'lease', id: 'lease-alex' },
        fileName: 'alex.pdf',
        mimeType: 'application/pdf',
        kind: 'LEASE',
        body: PDF,
      },
    );
    await service.upload(
      manager,
      {
        target: { kind: 'lease', id: 'lease-blake' },
        fileName: 'blake.pdf',
        mimeType: 'application/pdf',
        kind: 'LEASE',
        body: PDF,
      },
    );
    const view = await loadTenantLease(alex, {
      client: fakeClient(),
      files: service,
      now: new Date('2026-10-14T12:00:00Z'),
    });
    expect(view).toMatchObject({
      leaseId: 'lease-alex',
      tenantName: 'Alex Rivera',
      monthlyRentCents: 185000,
      occupants: ['Alex Rivera', 'Casey Rivera'],
      premises: 'Maple Court 4B',
      manager: { name: 'Jordan Mills', email: 'jordan@example.test', phone: null },
    });
    expect(view?.documents.map((d) => d.name)).toEqual(['alex.pdf']);
    expect(view?.notice).toMatchObject({ kind: 'move-out' });
  });

  it('says today’s rent, what is planned, and what they signed', async () => {
    const [own] = leases;
    const changed = {
      ...own,
      ...{ monthlyRent: '1900.00', noticeGivenAt: null, moveOutDate: null },
      rentSteps: [
        { from: '2025-12-01', rent: '1850.00', dueDay: 1 },
        { from: '2026-10-01', rent: '1900.00', dueDay: 1 },
        { from: '2026-11-01', rent: '1950.00', dueDay: 1 },
      ],
    };
    const see = (day: string, signed: { snapshot: unknown } | null = null) =>
      loadTenantLease(alex, {
        client: fakeClient([], [changed], signed),
        files: fileService().service,
        now: new Date(`${day}T12:00:00Z`),
      });
    const from = new Date('2026-11-01T00:00:00Z');
    expect(await see('2026-10-14')).toMatchObject({
      ...{ monthlyRentCents: 190_000, rentDueDay: 1, lateFeeCents: 7_500, graceDays: 5 },
      rentChanges: [{ from, rentCents: 195_000, dueDay: null }],
      whenSigned: {},
    });
    // On its day it counts, also before the hourly step has been there.
    expect(await see('2026-11-01')).toMatchObject({ monthlyRentCents: 195_000, rentChanges: [] });
    const snapshot = { monthlyRent: '1850', rentDueDay: 1, deposit: '1850', graceDays: 5 };
    expect((await see('2026-10-14', { snapshot }))?.whenSigned).toEqual({
      rent: 'When signed: $1,850',
    });
  });

  it('says what is charged with the rent, now and later', async () => {
    const [own] = leases;
    const rentExtras = [
      { id: 'later', name: 'Storage', amount: '25.00', from: '2026-11' },
      { id: 'over', name: 'Move-in special', amount: '-100.00', until: '2025-12' },
      { id: 'parking', name: 'Parking', amount: '50.00' },
    ];
    const changed = { ...own, rentDueDay: 1, rentExtras, noticeGivenAt: null, moveOutDate: null };
    const see = (day: string, signed: { snapshot: unknown } | null = null) =>
      loadTenantLease(alex, {
        client: fakeClient([], [changed], signed),
        files: fileService().service,
        now: new Date(`${day}T12:00:00Z`),
      });
    const view = await see('2026-10-14');
    // The rent is the rent alone, and what is over is not theirs to pay any more.
    expect(view).toMatchObject({ monthlyRentCents: 185_000, whenSigned: {} });
    expect(view!.extras.map(({ name, cents, state }) => [name, cents, state])).toEqual([
      ['Parking', 5_000, 'now'],
      ['Storage', 2_500, 'coming'],
    ]);
    const signed = { monthlyRent: '1850', rentDueDay: 1, deposit: '1850', graceDays: 5 };
    expect((await see('2026-10-14', { snapshot: signed }))?.whenSigned).toEqual({
      extras: 'When signed: none',
    });
  });
});

describe('tenant unit photos', () => {
  const photos = [
    {
      id: 'photo-4b',
      organizationId: ORG,
      unitId: 'unit-4b',
      kind: 'PHOTO',
      name: 'a.png',
      mimeType: 'image/png',
      storageKey: 'k/4b',
      sizeBytes: BigInt(9),
      leaseId: null,
      propertyId: null,
      createdAt: new Date(),
    },
    {
      id: 'photo-2a',
      organizationId: ORG,
      unitId: 'unit-2a',
      kind: 'PHOTO',
      name: 'b.png',
      mimeType: 'image/png',
      storageKey: 'k/2a',
      sizeBytes: BigInt(9),
      leaseId: null,
      propertyId: null,
      createdAt: new Date(),
    },
  ];
  const storage = {
    get: async (key: string) => (key.startsWith('k/') ? { body: PNG } : null),
  };

  it('serves a photo of the tenant own unit', async () => {
    const res = await readTenantUnitPhoto(alex, 'photo-4b', storage, fakeClient(photos));
    expect(res.document.mimeType).toBe('image/png');
    expect(res.body.byteLength).toBe(PNG.byteLength);
  });

  it("refuses a photo of someone else's unit", async () => {
    await expect(
      readTenantUnitPhoto(alex, 'photo-2a', storage, fakeClient(photos)),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('refuses managers on the tenant route', async () => {
    await expect(
      readTenantUnitPhoto(manager, 'photo-4b', storage, fakeClient(photos)),
    ).rejects.toBeInstanceOf(TenantPortalAccessError);
  });
});

describe('portal rules', () => {
  const now = new Date('2026-10-14T12:00:00Z');

  it('names one manager with their own number, one who can be called if there is any', async () => {
    const contact = (...managers: Array<{ name: string; email: string; phone: string | null }>) =>
      managerContact(ORG, {
        organization: { findUniqueOrThrow: async () => company('Mills Homes') },
        user: { findMany: async () => managers },
      } as never);
    const jordan = { name: 'Jordan Mills', email: 'jordan@example.test', phone: ' ' };
    const sam = { name: 'Sam Lee', email: 'sam@example.test', phone: '512 555 0100' };
    const person = { address: null, logo: null, isCompany: false };
    expect(await contact(jordan)).toEqual({ ...jordan, ...person, phone: null });
    expect(await contact(jordan, sam)).toEqual({ ...sam, ...person });
    const nobody = { name: 'your property manager', email: null, phone: null };
    expect(await contact()).toEqual({ ...nobody, ...person });
  });

  it('parses occupants', () => {
    expect(parseOccupants('Alex Rivera, Casey Rivera')).toEqual(['Alex Rivera', 'Casey Rivera']);
    expect(parseOccupants(null)).toEqual([]);
  });

  it('knows when a lease is about to end, and when somebody moves out', () => {
    const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
    const base = {
      endDate: day('2026-11-30'),
      term: 'FIXED' as const,
      noticeGivenAt: null,
      moveOutDate: null,
    };
    expect(leaseNotice(base, now)).toEqual({ kind: 'renewal' });
    expect(leaseNotice({ ...base, term: 'FIXED_THEN_MONTHLY' }, now)).toEqual({ kind: 'renewal' });
    const gone = { noticeGivenAt: day('2026-10-01'), moveOutDate: day('2026-11-30') };
    expect(leaseNotice({ ...base, ...gone }, now)).toEqual({ kind: 'move-out', ...gone });
    // From ninety days before its last day, and not after that.
    expect(leaseNotice({ ...base, endDate: day('2027-01-12') }, now)).toEqual({ kind: 'renewal' });
    expect(leaseNotice({ ...base, endDate: day('2027-01-13') }, now)).toBeNull();
    expect(leaseNotice({ ...base, endDate: day('2026-10-14') }, now)).toEqual({ kind: 'renewal' });
    expect(leaseNotice({ ...base, endDate: day('2026-10-13') }, now)).toBeNull();
    // The next lease is already set up.
    expect(leaseNotice({ ...base, followed: true }, now)).toBeNull();
    // Nothing ends, so nothing needs renewing.
    expect(leaseNotice({ ...base, term: 'MONTHLY' }, now)).toBeNull();
    expect(withoutRenewal(base)).toBe('Your lease ends Nov 30, 2026.');
    expect(withoutRenewal({ ...base, term: 'FIXED_THEN_MONTHLY' })).toBe(
      'Your lease goes on month to month.',
    );
  });

  it('says how a repair stands, with the day somebody comes while it is open', () => {
    const bookedFor = new Date('2026-10-21T00:00:00Z');
    expect(repairState({ status: 'NEW', bookedFor: null })).toBe('Received');
    expect(repairState({ status: 'ASSIGNED', bookedFor: null })).toBe('Scheduled');
    expect(repairState({ status: 'ASSIGNED', bookedFor })).toBe('Wed, Oct 21');
    expect(repairState({ status: 'IN_PROGRESS', bookedFor })).toBe('Wed, Oct 21');
    expect(repairState({ status: 'DONE', bookedFor })).toBe('Done');
    expect(repairState({ status: 'CANCELLED', bookedFor })).toBe('Cancelled');
  });

  it('opens only what a browser can show', () => {
    expect(canPreview('application/pdf')).toBe(true);
    expect(canPreview('image/png')).toBe(true);
    expect(canPreview('application/msword')).toBe(false);
  });
});
