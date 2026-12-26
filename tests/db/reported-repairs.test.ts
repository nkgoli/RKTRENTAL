import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadTenantRepairs } from '@/app/(tenant)/repairs/data';
import type { AuthSession } from '@/lib/auth/session';
import { db } from '@/lib/db/client';
import { serializeMaintenanceEditor } from '@/lib/maintenance/editor';
import {
  addRequestComment,
  createRequestAsManager,
  createRequestAsTenant,
  getMaintenanceEditor,
  listMaintenanceOptions,
  listTenantRequests,
  saveMaintenanceEditor,
} from '@/lib/maintenance/service';
import { createHome, type Home } from './home';

/** Repairs a tenant phones in: the manager enters them, and they are the tenant's all the same. */
const DAY = 86_400_000;
const day = (offset: number) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('reported repairs (PostgreSQL)', () => {
  let h: Home;
  let elsewhere: Home;
  let manager: AuthSession;
  let tom: AuthSession;
  let neighbour: { id: string };

  const lease = async (
    home: Home,
    unitId: string,
    tenantId: string,
    status: 'ACTIVE' | 'ENDED' = 'ACTIVE',
  ) =>
    db.lease.create({
      data: {
        organizationId: home.organizationId,
        unitId,
        startDate: new Date(`${day(-200)}T00:00:00.000Z`),
        endDate: new Date(`${day(status === 'ACTIVE' ? 165 : -20)}T00:00:00.000Z`),
        monthlyRent: '1500',
        deposit: '0',
        status,
        tenants: { create: { tenantId, isPrimary: true } },
      },
    });

  beforeAll(async () => {
    [h, elsewhere] = await Promise.all([createHome(db), createHome(db)]);
    const { organizationId } = h;
    const person = (name: string) => db.tenant.create({ data: { organizationId, name } });
    neighbour = await person('Nell Neighbour');
    const before = await person('Bea Before');
    await lease(h, h.unit.id, before.id, 'ENDED');
    await lease(h, h.unit.id, h.tenant.id);
    await lease(h, h.otherUnit.id, neighbour.id);
    await lease(elsewhere, elsewhere.unit.id, elsewhere.tenant.id);
    manager = { organizationId, subjectId: h.owner.id, role: 'OWNER' } as AuthSession;
    tom = {
      organizationId,
      subjectId: h.account.id,
      role: 'TENANT',
      tenantId: h.tenant.id,
    } as AuthSession;
  });
  afterAll(async () => {
    const mine = { organizationId: { in: [h, elsewhere].map((home) => home.organizationId) } };
    await db.maintenanceRequest.deleteMany({ where: mine });
    await db.lease.deleteMany({ where: mine });
    await db.organization.deleteMany({ where: { id: mine.organizationId } });
    await db.$disconnect();
  });

  const editor = async (id: string) =>
    serializeMaintenanceEditor((await getMaintenanceEditor(h.organizationId, id))!);
  const save = async (id: string, change: { tenantId?: string; reportedOn?: string }) => {
    const { title, description, priority, status, vendorId, updatedAt } = await editor(id);
    await saveMaintenanceEditor(
      manager,
      id,
      { title, description: description ?? '', priority, status, vendorId, updatedAt, ...change },
      {},
    );
  };

  it('offers whoever lives in each unit now', async () => {
    const { properties } = await listMaintenanceOptions(h.organizationId);
    expect(properties.flatMap(({ units }) => units)).toEqual([
      { id: h.unit.id, number: '1', tenants: [{ id: h.tenant.id, name: 'Tom Tenant' }] },
      { id: h.otherUnit.id, number: '2', tenants: [{ id: neighbour.id, name: 'Nell Neighbour' }] },
    ]);
  });

  it('are the tenant’s own from the day they called', async () => {
    const { id } = await createRequestAsManager(manager, {
      unitId: h.unit.id,
      title: 'Leaking tap',
      tenantId: h.tenant.id,
      reportedOn: day(-3),
    });
    const own = await loadTenantRepairs(tom);
    expect(own?.repairs).toMatchObject([
      { id, tenantId: h.tenant.id, createdAt: new Date(`${day(-3)}T12:00:00.000Z`) },
    ]);
    await addRequestComment(tom, id, 'It is getting worse.');
    expect(await listTenantRequests(h.organizationId, h.tenant.id, 5)).toMatchObject([{ id }]);

    const record = await editor(id);
    expect(record).toMatchObject({
      entered: true,
      reporter: { id: h.tenant.id, name: 'Tom Tenant' },
      hears: 'Tom Tenant',
      residents: [{ id: h.tenant.id, name: 'Tom Tenant' }],
      createdAt: `${day(-3)}T12:00:00.000Z`,
    });
    // Its history says when it was entered, and by whom.
    const opened = record.events.find(({ kind }) => kind === 'CREATED')!;
    expect(opened.actor?.name).toBe('Olive Owner');
    expect(Date.now() - Date.parse(opened.createdAt)).toBeLessThan(60_000);
  });

  it('can only come from somebody who lives there, on a day that has been', async () => {
    const report = (tenantId: string | null, reportedOn?: string) =>
      createRequestAsManager(manager, {
        unitId: h.unit.id,
        title: 'Not to be saved',
        tenantId,
        reportedOn,
      });
    const before = await db.tenant.findFirstOrThrow({
      where: { organizationId: h.organizationId, name: 'Bea Before' },
    });
    for (const { id } of [neighbour, before, elsewhere.tenant])
      await expect(report(id)).rejects.toThrow('Choose a tenant who lives in this unit.');
    await expect(report(null, day(2))).rejects.toThrow(
      'The date it was reported is in the future.',
    );
    await expect(report(null, 'soon')).rejects.toThrow('Enter the date it was reported.');
    expect(await db.maintenanceRequest.count({ where: { title: 'Not to be saved' } })).toBe(0);
  });

  it('are put right where a manager entered them, and nowhere else', async () => {
    const entered = await createRequestAsManager(manager, { unitId: h.unit.id, title: 'Gutter' });
    expect(Date.now() - entered.createdAt.getTime()).toBeLessThan(60_000);
    await save(entered.id, { tenantId: h.tenant.id, reportedOn: day(-9) });
    expect(await editor(entered.id)).toMatchObject({
      reporter: { id: h.tenant.id },
      createdAt: `${day(-9)}T12:00:00.000Z`,
    });
    await expect(save(entered.id, { tenantId: neighbour.id })).rejects.toThrow(
      'lives in this unit',
    );
    await save(entered.id, { tenantId: '' });
    expect((await editor(entered.id)).reporter).toBeNull();

    const sent = await createRequestAsTenant(tom, { unitId: h.unit.id, title: 'No hot water' });
    await save(sent.id, { tenantId: '', reportedOn: day(-9) });
    expect(await editor(sent.id)).toMatchObject({
      entered: false,
      reporter: { id: h.tenant.id },
      createdAt: sent.createdAt.toISOString(),
    });
  });
});
