import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthSession } from '@/lib/auth/session';
import { db } from '@/lib/db/client';
import { recordRepair } from '@/lib/maintenance/record';
import type { RepairInput } from '@/lib/maintenance/stages';
import { d } from './landlord';
import { createHome, type Home } from './home';

/** Repairs a manager writes down: what was phoned in, who comes, and what it cost in the end. */
const now = new Date('2026-12-24T15:00:00.000Z');

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('recorded repairs (PostgreSQL)', () => {
  let h: Home;
  let elsewhere: Home;
  let manager: AuthSession;
  beforeAll(async () => {
    [h, elsewhere] = await Promise.all([createHome(db), createHome(db)]);
    manager = {
      organizationId: h.organizationId,
      subjectId: h.owner.id,
      role: 'MANAGER',
    } as AuthSession;
    await db.lease.create({
      data: {
        organizationId: h.organizationId,
        unitId: h.unit.id,
        startDate: d('2026-12-01'),
        endDate: d('2027-11-30'),
        monthlyRent: '1500',
        deposit: '0',
        status: 'ACTIVE',
        tenants: { create: { tenantId: h.tenant.id, isPrimary: true } },
      },
    });
  });
  afterAll(async () => {
    const mine = { organizationId: { in: [h, elsewhere].map((home) => home.organizationId) } };
    await db.maintenanceRequest.deleteMany({ where: mine });
    await db.lease.deleteMany({ where: mine });
    await db.organization.deleteMany({ where: { id: mine.organizationId } });
    await db.$disconnect();
  });

  const input = (over: Partial<RepairInput> = {}): RepairInput => ({
    title: 'Kitchen sink leak',
    stage: 'TODO',
    day: d('2026-12-24'),
    vendor: null,
    tenantId: null,
    costCents: null,
    ...over,
  });
  // Every step a minute after the one before it.
  let minutes = 0;
  const later = () => ({ now: new Date(now.getTime() + minutes++ * 60_000) });
  const add = async (over: Partial<RepairInput> = {}, unitId = h.unit.id) =>
    recordRepair(manager, { unitId }, input(over), { now });
  const further = (requestId: string, over: Partial<RepairInput>) =>
    recordRepair(manager, { requestId }, input(over), later());
  const saved = (id: string) =>
    db.maintenanceRequest.findUniqueOrThrow({
      where: { id },
      include: { events: { orderBy: { createdAt: 'asc' } } },
    });
  const history = async (id: string) =>
    (await saved(id)).events.map(({ kind, body, toStatus }) => [kind, body ?? toStatus]);

  it('takes one from the first call to the bill', async () => {
    const { requestId, changed } = await add({ stage: 'URGENT', tenantId: h.tenant.id });
    expect(changed).toBe(false);
    expect(await saved(requestId)).toMatchObject({
      title: 'Kitchen sink leak',
      priority: 'URGENT',
      status: 'NEW',
      tenantId: h.tenant.id,
      propertyId: h.property.id,
      bookedFor: null,
      createdAt: now,
    });

    const booked = { stage: 'BOOKED', day: d('2027-01-06'), vendor: 'Keyline Services' } as const;
    expect(await further(requestId, booked)).toEqual({ requestId, changed: true });
    // Somebody comes, and it is no less urgent.
    expect(await saved(requestId)).toMatchObject({
      priority: 'URGENT',
      status: 'ASSIGNED',
      vendorName: 'Keyline Services',
      bookedFor: d('2027-01-06'),
    });
    // Another day is no news about how far it is.
    expect(await further(requestId, { ...booked, day: d('2027-01-08') })).toMatchObject({
      changed: false,
    });

    await further(requestId, {
      stage: 'DONE',
      day: d('2026-12-23'),
      vendor: 'keyline services',
      costCents: 18_050,
    });
    const done = await saved(requestId);
    expect(done).toMatchObject({ status: 'DONE', vendorName: 'Keyline Services' });
    expect(done.completedAt?.toISOString().slice(0, 10)).toBe('2026-12-23');
    expect(await history(requestId)).toEqual([
      ['CREATED', null],
      ['VENDOR_ASSIGNED', 'Keyline Services'],
      ['STATUS_CHANGED', 'ASSIGNED'],
      ['STATUS_CHANGED', 'DONE'],
    ]);
    // The same vendor, however the name was typed.
    const { organizationId } = h;
    expect(await db.vendor.count({ where: { organizationId } })).toBe(1);
    const [cost, ...more] = await db.expense.findMany({ where: { organizationId } });
    expect(more).toEqual([]);
    expect(cost).toMatchObject({
      propertyId: h.property.id,
      category: 'REPAIRS',
      description: 'Kitchen sink leak · 1',
      vendor: 'Keyline Services',
      occurredOn: d('2026-12-23'),
    });
    expect(cost.amount.toFixed(2)).toBe('180.50');

    await expect(further(requestId, booked)).rejects.toThrow('This repair is closed.');
  });

  it('can be done already, and on another day than today', async () => {
    const { requestId } = await add({ stage: 'DONE', day: d('2026-12-02') });
    const { createdAt, completedAt, status } = await saved(requestId);
    expect(status).toBe('DONE');
    for (const moment of [createdAt, completedAt!])
      expect(moment.toISOString().slice(0, 10)).toBe('2026-12-02');
  });

  it('is no longer urgent when the manager says so', async () => {
    const { requestId } = await add({ stage: 'URGENT' });
    await further(requestId, { stage: 'TODO' });
    expect(await saved(requestId)).toMatchObject({ priority: 'NORMAL', status: 'NEW' });
    // Who comes was called off.
    await further(requestId, { stage: 'BOOKED', day: d('2027-01-06') });
    await further(requestId, { stage: 'TODO' });
    expect(await saved(requestId)).toMatchObject({ status: 'NEW', bookedFor: null });
  });

  it('is for a home and a tenant of this landlord', async () => {
    await expect(add({}, elsewhere.unit.id)).rejects.toThrow('This home was removed.');
    await expect(add({ tenantId: elsewhere.tenant.id })).rejects.toThrow(
      'Choose a tenant who lives here.',
    );
    await expect(add({ tenantId: h.tenant.id }, h.otherUnit.id)).rejects.toThrow(
      'Choose a tenant who lives here.',
    );
    const { requestId } = await add();
    const stranger = { ...manager, organizationId: elsewhere.organizationId };
    await expect(recordRepair(stranger, { requestId }, input(), { now })).rejects.toThrow(
      'This repair was removed.',
    );
    await expect(
      recordRepair({ ...manager, role: 'TENANT' } as AuthSession, { requestId }, input(), { now }),
    ).rejects.toThrow('Manager access required');
    expect(await saved(requestId)).toMatchObject({ status: 'NEW' });
  });
});
