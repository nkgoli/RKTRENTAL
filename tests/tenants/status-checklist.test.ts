import { describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { deriveSetupChecklist } from '@/lib/tenants/status';
import { organizationTenants } from '@/lib/tenants/queries';

describe('tenant setup checklist', () => {
  it('derives bank and card from the saved payment methods', () => {
    expect(deriveSetupChecklist([{ type: 'ach' }])).toEqual({
      invited: 'not-applicable',
      accepted: 'not-applicable',
      bankAdded: 'complete',
      bankVerified: 'not-applicable',
      cardOnFile: 'incomplete',
    });
    expect(deriveSetupChecklist([{ type: 'card' }])).toMatchObject({
      bankAdded: 'incomplete',
      cardOnFile: 'complete',
    });
    expect(deriveSetupChecklist([])).toMatchObject({
      bankAdded: 'incomplete',
      cardOnFile: 'incomplete',
    });
  });

  it('keeps setup scoped to the organization and to each tenant on a lease', async () => {
    const findMany = vi.fn().mockResolvedValue([
      {
        id: 'lease-1',
        unitId: 'unit-1',
        status: 'ACTIVE',
        startDate: new Date('2026-01-01'),
        endDate: new Date('2026-12-31'),
        unit: {
          id: 'unit-1',
          number: '4B',
          isImplicit: false,
          property: { id: 'property-1', name: 'Maple Court' },
          leases: [{ status: 'ACTIVE', startDate: new Date('2026-01-01') }],
        },
        tenants: [
          {
            tenant: {
              id: 'alex',
              name: 'Alex',
              email: 'alex@example.com',
              phone: null,
              paymentMethods: [{ type: 'ach' }],
              autopays: [{ unitId: 'unit-1' }],
            },
          },
          {
            tenant: {
              id: 'sam',
              name: 'Sam',
              email: null,
              phone: null,
              paymentMethods: [{ type: 'card' }],
              autopays: [{ unitId: 'another home' }],
            },
          },
        ],
      },
    ]);
    const providerConnection = { findUnique: vi.fn().mockResolvedValue(null) };
    const client = { lease: { findMany }, providerConnection } as unknown as PrismaClient;
    const setupRows = () =>
      organizationTenants('org-1', client, new Date('2026-10-01')).setupRows();
    const rows = await setupRows();
    expect(findMany.mock.calls[0][0].where).toEqual({
      organizationId: 'org-1',
      status: { in: ['ACTIVE', 'DRAFT'] },
    });
    const { paymentMethods, autopays } =
      findMany.mock.calls[0][0].include.tenants.include.tenant.include;
    // What they removed, can't confirm, or the bank has turned down for good is of no use.
    expect(paymentMethods.where).toEqual({
      organizationId: 'org-1',
      provider: 'mock',
      accountId: null,
      type: { in: ['ach', 'card'] },
      confirmUrl: null,
      problem: null,
      removedAt: null,
    });
    expect(autopays.where).toEqual({ organizationId: 'org-1', stoppedAt: null });
    expect(rows).toHaveLength(2);
    expect(rows[0].checklist).toMatchObject({ bankAdded: 'complete', cardOnFile: 'incomplete' });
    expect(rows[1].checklist).toMatchObject({ bankAdded: 'incomplete', cardOnFile: 'complete' });
    expect(rows.map(({ autopay }) => autopay)).toEqual([true, false]);
    // The renewal has begun without them, so there is nothing left to set up.
    const [lease] = await findMany();
    const renewal = { status: 'ACTIVE', startDate: new Date('2026-09-01') };
    const unit = { ...lease.unit, leases: [...lease.unit.leases, renewal] };
    findMany.mockResolvedValueOnce([{ ...lease, unit }]);
    expect(await setupRows()).toEqual([]);
    // Where nobody can pay online, there is nothing to set up for it.
    vi.stubEnv('ROCKETRENTAL_SANDBOX', 'false');
    expect((await setupRows()).map(({ checklist }) => checklist)).toEqual([null, null]);
    vi.unstubAllEnvs();
  });
});
