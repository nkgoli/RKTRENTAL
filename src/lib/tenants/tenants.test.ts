import type { PrismaClient } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { defaultLeaseEnd, initials } from './format';
import { buildTenantWhere, organizationTenants } from './queries';
import {
  createTenant,
  moveInTenant,
  moveOutTenant,
  TenantServiceError,
  updateTenant,
} from './service';
import { deriveStatus, matchesStatusFilter, parseStatusFilter } from './status';
import { parseNewTenantInput, parseNoteInput, parseTenantInput } from './validation';

const form = (values: Record<string, string>) => new Map(Object.entries(values));

describe('parseTenantInput', () => {
  it('trims, lowercases email and nulls blanks', () => {
    const result = parseTenantInput(
      form({ name: '  Jamie Doe ', email: ' Jamie@Email.com ', phone: '' }),
    );
    expect(result).toEqual({
      ok: true,
      data: {
        name: 'Jamie Doe',
        email: 'jamie@email.com',
        phone: null,
        emergencyContactName: null,
        emergencyContactPhone: null,
        emergencyContactRelationship: null,
      },
    });
  });

  it('requires a name and rejects bad email and phone', () => {
    const result = parseTenantInput(form({ name: ' ', email: 'nope', phone: 'abc' }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(Object.keys(result.errors).sort()).toEqual(['email', 'name', 'phone']);
  });

  it('accepts formatted phone numbers', () => {
    const result = parseTenantInput(form({ name: 'A', phone: '(555) 010-2030' }));
    expect(result.ok).toBe(true);
  });
});

describe('parseNewTenantInput', () => {
  it('parses an optional unit and move-in date', () => {
    const result = parseNewTenantInput(form({ name: 'A', unitId: 'u1', moveInDate: '2026-11-01' }));
    expect(result.ok && result.data.moveInDate?.toISOString()).toBe('2026-11-01T00:00:00.000Z');
  });

  it('rejects impossible dates and dates without a unit', () => {
    const bad = parseNewTenantInput(form({ name: 'A', unitId: 'u1', moveInDate: '2026-02-31' }));
    expect(!bad.ok && bad.errors.moveInDate).toBeTruthy();
    const noUnit = parseNewTenantInput(form({ name: 'A', moveInDate: '2026-11-01' }));
    expect(!noUnit.ok && noUnit.errors.unitId).toBeTruthy();
  });
});

describe('status helpers', () => {
  it('derives status from lease states and late rent', () => {
    expect(deriveStatus(['ACTIVE'], false)).toBe('CURRENT');
    expect(deriveStatus(['ACTIVE', 'ENDED'], true)).toBe('LATE');
    expect(deriveStatus(['ENDED'], false)).toBe('PAST');
    expect(deriveStatus(['ENDED'], true)).toBe('PAST');
    expect(deriveStatus(['DRAFT'], false)).toBe('PROSPECT');
    expect(deriveStatus([], false)).toBe('PROSPECT');
  });

  it('parses and matches filters', () => {
    expect(parseStatusFilter('late')).toBe('late');
    expect(parseStatusFilter('bogus')).toBe('all');
    expect(matchesStatusFilter('LATE', 'late')).toBe(true);
    expect(matchesStatusFilter('PAST', 'current')).toBe(false);
  });

  it('formats helpers', () => {
    expect(initials('Alex Rivera')).toBe('AR');
    expect(defaultLeaseEnd(new Date('2025-12-01T00:00:00Z')).toISOString()).toBe(
      '2026-11-30T00:00:00.000Z',
    );
  });
});

describe('organization scoping', () => {
  it('always includes the organization in list filters', () => {
    expect(buildTenantWhere('org-1')).toEqual({ organizationId: 'org-1' });
    const where = buildTenantWhere('org-1', { q: 'alex', propertyId: 'p1' });
    expect(where.organizationId).toBe('org-1');
    expect(JSON.stringify(where.AND)).toContain('"organizationId":"org-1"');
  });

  it('refuses a blank organization', () => {
    expect(() => organizationTenants(' ')).toThrow('organizationId is required');
  });

  it('scopes detail and list reads', async () => {
    const findFirst = vi.fn().mockResolvedValue(null);
    const findMany = vi.fn().mockResolvedValue([]);
    const client = { tenant: { findFirst, findMany } } as unknown as PrismaClient;
    const tenants = organizationTenants('org-1', client);
    expect(await tenants.detail('t1')).toBeNull();
    expect(findFirst.mock.calls[0][0].where).toEqual({ id: 't1', organizationId: 'org-1' });
    await tenants.list({ q: 'x' });
    expect(findMany.mock.calls[0][0].where.organizationId).toBe('org-1');
  });
});

/** Raw SQL text for each tagged-template `$queryRaw` call, with its bound values. */
const rawCalls = (mock: ReturnType<typeof vi.fn>) =>
  mock.mock.calls.map(([strings, ...values]) => ({
    sql: (strings as TemplateStringsArray).join('?'),
    values,
  }));

function fakeTx(overrides: Record<string, unknown>) {
  // Contact writes take an advisory lock, then look up email matches with raw SQL.
  const contactMatches: Array<{ id: string }> = [];
  const tx = {
    contactMatches,
    $queryRaw: vi.fn(async (strings: TemplateStringsArray) =>
      strings.join('').includes('FROM "Tenant"') ? contactMatches : [],
    ),
    $executeRaw: vi.fn().mockResolvedValue(0),
    charge: {
      findMany: vi.fn().mockResolvedValue([]),
      createMany: vi.fn().mockResolvedValue({ count: 1 }),
      update: vi.fn(),
    },
    payment: { findMany: vi.fn().mockResolvedValue([]) },
    tenant: {
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({ id: 't-new' }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    unit: { findFirst: vi.fn(), updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    leaseTenant: { create: vi.fn() },
    leaseEvent: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
    lease: {
      findFirst: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      create: vi.fn().mockResolvedValue({ id: 'l-new' }),
      update: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      count: vi.fn().mockResolvedValue(0),
    },
    ...overrides,
  };
  const client = {
    $transaction: (fn: (t: unknown) => unknown) => fn(tx),
  } as unknown as PrismaClient;
  return { tx, client };
}

describe('createTenant', () => {
  const input = { name: 'A', email: 'a@x.com', phone: null, unitId: null, moveInDate: null };

  it('creates a tenant in the caller organization', async () => {
    const { tx, client } = fakeTx({});
    expect(await createTenant('org-1', input, client)).toEqual({
      tenantId: 't-new',
      leaseId: null,
    });
    expect(tx.tenant.create.mock.calls[0][0].data.organizationId).toBe('org-1');
    const [lock, match] = rawCalls(tx.$queryRaw);
    expect(lock.sql).toContain('pg_advisory_xact_lock');
    expect(lock.values).toEqual(['tenant-contacts:org-1']);
    expect(match.sql).toContain('FROM "Tenant"');
    expect(match.values).toEqual(['org-1', 'a@x.com']);
  });

  it('rejects duplicate emails', async () => {
    const { tx, client } = fakeTx({});
    tx.contactMatches.push({ id: 'other' });
    await expect(createTenant('org-1', input, client)).rejects.toBeInstanceOf(TenantServiceError);
    expect(tx.tenant.create).not.toHaveBeenCalled();
  });

  it('rejects a unit outside the organization', async () => {
    const { tx, client } = fakeTx({});
    tx.unit.findFirst.mockResolvedValue(null);
    await expect(createTenant('org-1', { ...input, unitId: 'u-other' }, client)).rejects.toThrow(
      'Unit not found',
    );
    expect(tx.unit.findFirst.mock.calls[0][0].where.organizationId).toBe('org-1');
  });

  it('drafts a lease for a vacant unit', async () => {
    const { tx, client } = fakeTx({});
    tx.unit.findFirst.mockResolvedValue({ id: 'u1', listedRent: { toString: () => '1850.00' } });
    tx.lease.findFirst.mockResolvedValue(null);
    const result = await createTenant(
      'org-1',
      { ...input, unitId: 'u1', moveInDate: new Date('2026-11-01T00:00:00Z') },
      client,
    );
    expect(result.leaseId).toBe('l-new');
    expect(tx.leaseTenant.create.mock.calls[0][0].data).toMatchObject({
      organizationId: 'org-1',
      tenantId: 't-new',
      isPrimary: true,
    });
    const data = tx.lease.create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      organizationId: 'org-1',
      unitId: 'u1',
      status: 'DRAFT',
      monthlyRent: 1850,
    });
  });

  it('rejects a unit that already has a lease', async () => {
    const { tx, client } = fakeTx({});
    tx.unit.findFirst.mockResolvedValue({ id: 'u1', listedRent: null });
    tx.lease.findFirst.mockResolvedValue({ id: 'l1' });
    await expect(createTenant('org-1', { ...input, unitId: 'u1' }, client)).rejects.toThrow(
      'already has a lease',
    );
  });
});

describe('updateTenant', () => {
  it('scopes the update and fails when nothing matches', async () => {
    const { tx, client } = fakeTx({});
    tx.tenant.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      updateTenant('org-1', 't1', { name: 'A', email: null, phone: null }, client),
    ).rejects.toThrow('Tenant not found');
    expect(tx.tenant.updateMany.mock.calls[0][0].where).toEqual({
      id: 't1',
      organizationId: 'org-1',
    });
  });
});

describe('move-in and move-out', () => {
  const lease = (status: string) => ({
    id: 'l1',
    unitId: 'u1',
    status,
    startDate: new Date('2025-12-01T00:00:00Z'),
    endDate: new Date('2026-11-30T00:00:00Z'),
    term: 'FIXED',
    monthlyRent: '1850.00',
    lateFee: '75.00',
    rentDueDay: 1,
    prorateFirstMonth: true,
    moveOutDate: null,
    unit: { property: { state: 'TX' } },
  });
  /** What the lease said before it ended. */
  const before = {
    status: 'ACTIVE',
    endDate: '2026-11-30',
    moveOutDate: null,
    others: [],
    at: '2026-06-15T00:00:00.000Z',
  };

  it('activates a draft lease and occupies the unit', async () => {
    const { tx, client } = fakeTx({});
    const terms = {
      monthlyRent: '1850.00',
      deposit: '1850.00',
      moveInFee: '0',
      petDeposit: '0',
      prorateFirstMonth: true,
      rentDueDay: 1,
      draft: null,
    };
    // Nobody else lives there.
    tx.lease.findFirst.mockImplementation(async ({ where }: { where: { status?: string } }) =>
      where.status === 'ACTIVE' ? null : { ...lease('DRAFT'), ...terms },
    );
    await moveInTenant('org-1', 't1', 'l1', client);
    expect(tx.lease.findFirst.mock.calls[0][0].where.organizationId).toBe('org-1');
    expect(tx.lease.update).toHaveBeenCalledWith({
      where: { id: 'l1' },
      data: { status: 'ACTIVE' },
    });
    expect(tx.unit.updateMany.mock.calls[0][0]).toEqual({
      where: { id: 'u1', organizationId: 'org-1' },
      data: { status: 'OCCUPIED' },
    });
  });

  it('refuses to move in a lease that is not a draft or whose unit is taken', async () => {
    const a = fakeTx({});
    a.tx.lease.findFirst.mockResolvedValueOnce(lease('ACTIVE'));
    await expect(moveInTenant('org-1', 't1', 'l1', a.client)).rejects.toThrow('draft');
    const b = fakeTx({});
    b.tx.lease.findFirst
      .mockResolvedValueOnce(lease('DRAFT'))
      .mockResolvedValueOnce({ id: 'other' });
    await expect(moveInTenant('org-1', 't1', 'l1', b.client)).rejects.toThrow('active lease');
  });

  it('ends an active lease and vacates the unit', async () => {
    const { tx, client } = fakeTx({});
    tx.lease.findFirst.mockResolvedValue(lease('ACTIVE'));
    tx.lease.findMany.mockImplementation(async ({ where }: { where: { startDate?: object } }) =>
      where.startDate ? [{ id: 'l0', moveOutDate: new Date('2025-11-30T00:00:00Z') }] : [],
    );
    const today = new Date('2026-06-15T00:00:00Z');
    await moveOutTenant('org-1', 't1', 'l1', client, today, undefined, 'Jordan');
    expect(tx.lease.updateMany.mock.calls[0][0].data).toEqual({
      status: 'ENDED',
      moveOutDate: today,
      endDate: today,
      beforeEnd: { ...before, others: [{ id: 'l0', moveOutDate: '2025-11-30' }] },
    });
    // The lease this one renewed is over as well.
    expect(tx.lease.findMany).toHaveBeenCalledWith({
      where: {
        organizationId: 'org-1',
        unitId: 'u1',
        status: 'ACTIVE',
        startDate: { lt: lease('ACTIVE').startDate },
      },
      select: { id: true, moveOutDate: true },
    });
    expect(tx.lease.updateMany.mock.calls[1][0]).toEqual({
      where: { organizationId: 'org-1', id: { in: ['l0'] } },
      data: { status: 'ENDED', moveOutDate: null },
    });
    expect(tx.unit.updateMany.mock.calls[0][0].data).toEqual({ status: 'VACANT' });
    expect(tx.leaseEvent.createMany.mock.calls[0][0].data).toMatchObject([
      { leaseId: 'l1', kind: 'NOTE', actorName: 'Jordan', message: 'Moved out Jun 15, 2026' },
    ]);
  });

  it('keeps the dates of a signed lease and records the move-out beside them', async () => {
    const { tx, client } = fakeTx({});
    tx.lease.findFirst.mockResolvedValue({ ...lease('ACTIVE'), eSignStatus: 'SIGNED' });
    await moveOutTenant('org-1', 't1', 'l1', client, new Date('2026-06-15T00:00:00Z'));
    expect(tx.lease.updateMany.mock.calls[0][0].data).toEqual({
      status: 'ENDED',
      moveOutDate: new Date('2026-06-15T00:00:00Z'),
      beforeEnd: before,
    });
  });

  it('keeps the unit occupied when another lease is active, and rejects other orgs', async () => {
    const a = fakeTx({});
    a.tx.lease.findFirst.mockResolvedValue(lease('ACTIVE'));
    a.tx.lease.count.mockResolvedValue(1);
    await moveOutTenant('org-1', 't1', 'l1', a.client);
    expect(a.tx.unit.updateMany).not.toHaveBeenCalled();
    const b = fakeTx({});
    b.tx.lease.findFirst.mockResolvedValue(null);
    await expect(moveOutTenant('org-2', 't1', 'l1', b.client)).rejects.toThrow('Lease not found');
  });
});

describe('tenant notes and emergency contacts', () => {
  it('parses emergency contact fields', () => {
    const result = parseTenantInput(
      form({
        name: 'Alex',
        emergencyContactName: ' Maria ',
        emergencyContactPhone: '(512) 555-0142',
        emergencyContactRelationship: 'Mother',
      }),
    );
    expect(result).toMatchObject({
      ok: true,
      data: { emergencyContactName: 'Maria', emergencyContactRelationship: 'Mother' },
    });
  });

  it('rejects an invalid emergency phone and blank notes', () => {
    const bad = parseTenantInput(form({ name: 'Alex', emergencyContactPhone: 'abc' }));
    expect(bad.ok).toBe(false);
    expect(parseNoteInput(form({ body: '   ' })).ok).toBe(false);
    expect(parseNoteInput(form({ body: ' Called ' }))).toEqual({
      ok: true,
      data: { body: 'Called' },
    });
  });
});
