import type { PrismaClient } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { collectionMonths, loadDashboardData, overdueSummary } from '@/lib/dashboard/queries';
import type { RentSchedule } from '@/lib/ledger/core';

const now = new Date('2026-10-14T12:00:00.000Z');
const day = (value: string) => new Date(`${value}T00:00:00.000Z`);
const schedule = (dates: Pick<RentSchedule, 'startDate' | 'endDate'> & Partial<RentSchedule>) => ({
  id: 'L',
  status: 'ACTIVE' as const,
  term: 'FIXED' as const,
  monthlyRentCents: 100_000,
  lateFeeCents: 0,
  graceDays: 5,
  nextStart: null,
  ...dates,
});

describe('dashboard ledger summaries', () => {
  it('plots expected rent and only settled payments for each of the last six months', () => {
    const series = collectionMonths(
      [
        {
          schedule: schedule({ startDate: day('2026-09-16'), endDate: day('2027-01-31') }),
          payments: [
            { status: 'SUCCEEDED', amount: '1000.00', paidAt: new Date('2026-09-03T00:00:00Z') },
            { status: 'SUCCEEDED', amount: '850.00', paidAt: new Date('2026-10-03T00:00:00Z') },
            { status: 'FAILED', amount: '500.00', paidAt: new Date('2026-10-04T00:00:00Z') },
            { status: 'REFUNDED', amount: '250.00', paidAt: new Date('2026-10-05T00:00:00Z') },
          ],
        },
      ],
      now,
    );

    expect(series.map((month) => month.key)).toEqual([
      '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10',
    ]);
    // It began in the middle of September.
    expect(series.at(-2)).toMatchObject({ dueCents: 50_000, collectedCents: 100_000 });
    expect(series.at(-1)).toMatchObject({ dueCents: 100_000, collectedCents: 85_000 });
  });

  it('expects what a manager made of the rent, for its first days as well', () => {
    const lease = schedule({ startDate: day('2026-08-16'), endDate: day('2027-07-31') });
    const change = (key: string, amount: string, originalAmount: string | null) => ({
      description: `${key.split('-').length === 3 ? 'prorated' : 'rent'}:${lease.id}:${key}`,
      amount,
      originalAmount,
    });
    const charges = [
      change('2026-08-16', '100.00', '516.13'),
      change('2026-09', '0.00', '1000.00'),
      // Charged at another rent, and nobody has changed that since.
      change('2026-10', '900.00', null),
      { description: 'Lost key', amount: '10.00', originalAmount: '20.00' },
    ];
    const due = (rows: typeof charges) =>
      collectionMonths([{ schedule: lease, payments: [], charges: rows }], now)
        .slice(-3)
        .map(({ dueCents }) => dueCents);
    expect(due([])).toEqual([51_613, 100_000, 100_000]);
    expect(due(charges)).toEqual([10_000, 0, 100_000]);
  });

  it('counts what somebody pays after leaving, and no rent for a lease that was called off', () => {
    const paid = (on: string) => [{ status: 'SUCCEEDED', amount: '1000.00', paidAt: day(on) }];
    const lease = (
      status: RentSchedule['status'],
      startDate: string,
      endDate: string,
      payments: ReturnType<typeof paid> = [],
    ) => ({
      schedule: schedule({ status, startDate: day(startDate), endDate: day(endDate) }),
      payments,
    });
    const series = collectionMonths(
      [
        lease('ENDED', '2026-01-01', '2026-08-31', paid('2026-10-05')),
        lease('TERMINATED', '2026-09-10', '2026-09-10'),
        // It begins in November, and its deposit came in with the signature.
        lease('ACTIVE', '2026-11-01', '2027-10-31', paid('2026-10-20')),
      ],
      now,
    );
    expect(series.map(({ dueCents, collectedCents }) => [dueCents, collectedCents])).toEqual([
      [100_000, 0], [100_000, 0], [100_000, 0], [100_000, 0], [0, 0], [0, 200_000],
    ]);
  });

  it('counts a month once when a lease was renewed partway through it', () => {
    const [startDate, endDate] = [day('2026-08-16'), day('2027-08-15')];
    const series = collectionMonths(
      [
        {
          schedule: schedule({
            startDate: day('2025-08-16'),
            endDate: day('2026-08-15'),
            nextStart: startDate,
            nextRent: startDate,
          }),
          payments: [],
        },
        { schedule: schedule({ startDate, endDate }), payments: [] },
      ],
      now,
    );
    expect(new Set(series.map(({ dueCents }) => dueCents))).toEqual(new Set([100_000]));
  });

  it('counts unpaid rent after grace and ledger late fees as overdue', () => {
    const summary = overdueSummary(
      [
        {
          id: 'lease-late',
          lateFee: '75.00',
          graceDays: 5,
          charges: [
            {
              id: 'rent-oct', leaseId: 'lease-late', kind: 'RENT', amount: '1850.00',
              dueDate: new Date('2026-10-01T00:00:00Z'), description: 'rent:lease-late:2026-10',
            },
            {
              id: 'fee-oct', leaseId: 'lease-late', kind: 'LATE_FEE', amount: '75.00',
              dueDate: new Date('2026-10-07T00:00:00Z'), description: 'late-fee:lease-late:2026-10',
            },
          ],
          payments: [
            {
              id: 'partial', leaseId: 'lease-late', amount: '1000.00', status: 'SUCCEEDED',
              paidAt: new Date('2026-10-03T00:00:00Z'), createdAt: new Date('2026-10-03T00:00:00Z'),
            },
            {
              id: 'failed', leaseId: 'lease-late', amount: '600.00', status: 'FAILED',
              paidAt: new Date('2026-10-04T00:00:00Z'), createdAt: new Date('2026-10-04T00:00:00Z'),
            },
          ],
        },
        {
          id: 'lease-in-grace', lateFee: '0.00', graceDays: 5,
          charges: [{
            id: 'rent-recent', leaseId: 'lease-in-grace', kind: 'RENT', amount: '900.00',
            dueDate: new Date('2026-10-13T00:00:00Z'), description: 'rent:lease-in-grace:2026-10',
          }],
          payments: [],
        },
      ],
      new Date('2026-10-14T23:59:59.999Z'),
    );

    expect(summary).toEqual({ overdueCents: 92_500, overdueLeaseCount: 1 });
  });
});

describe('loadDashboardData', () => {
  it('scopes its portfolio queries to the signed-in organization and returns linked expiring leases', async () => {
    const lease = {
      id: 'seed-lease-maple-11',
      organizationId: 'org-1',
      unitId: 'unit-1',
      status: 'ACTIVE',
      term: 'FIXED',
      startDate: new Date('2025-12-01T00:00:00Z'),
      endDate: new Date('2026-11-30T00:00:00Z'),
      monthlyRent: '1850.00',
      lateFee: '75.00',
      graceDays: 5,
      unit: {
        id: 'unit-1', number: '4B', isImplicit: false,
        property: { id: 'property-1', name: 'Maple Court', archivedAt: null },
      },
      tenants: [{ isPrimary: true, tenant: { id: 'tenant-1', name: 'Alex Rivera' } }],
      charges: [
        {
          id: 'rent-oct', leaseId: 'seed-lease-maple-11', organizationId: 'org-1', kind: 'RENT',
          amount: '1850.00', dueDate: new Date('2026-10-01T00:00:00Z'), description: 'rent:seed-lease-maple-11:2026-10',
        },
      ],
      payments: [
        {
          id: 'payment-1', leaseId: 'seed-lease-maple-11', organizationId: 'org-1', amount: '1850.00',
          status: 'SUCCEEDED', paidAt: new Date('2026-10-03T09:12:00Z'), createdAt: new Date('2026-10-03T09:12:00Z'),
        },
      ],
      events: [
        {
          id: 'event-1', kind: 'SIGNED', createdAt: new Date('2026-10-10T12:00:00Z'),
          message: 'Lease signed', tenant: { name: 'Alex Rivera' },
        },
      ],
    };
    const client = {
      unit: {
        findMany: vi.fn().mockResolvedValue([
          { propertyId: 'property-1', status: 'OCCUPIED' },
          // Its lease has ended, but nobody has moved out: the property pages call it occupied too.
          { propertyId: 'property-1', status: 'OCCUPIED' },
          { propertyId: 'property-1', status: 'VACANT' },
          { propertyId: 'property-1', status: 'TURNOVER' },
        ]),
      },
      lease: { findMany: vi.fn().mockResolvedValue([lease]) },
      application: {
        count: vi.fn().mockResolvedValue(2),
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'application-1', status: 'SCREENING', applicantName: 'Olivia Reed',
            appliedAt: new Date('2026-10-12T12:00:00Z'),
            unit: {
              id: 'unit-2', number: '3A', isImplicit: false,
              property: { id: 'property-1', name: 'Maple Court' },
            },
          },
        ]),
      },
    } as unknown as PrismaClient;
    const maintenanceBoard = vi.fn().mockResolvedValue([
      { status: 'NEW', priority: 'URGENT' },
      { status: 'IN_PROGRESS', priority: 'NORMAL' },
      { status: 'DONE', priority: 'URGENT' },
    ]);

    const dashboard = await loadDashboardData('org-1', now, client, maintenanceBoard);
    const leaseQuery = vi.mocked(client.lease.findMany).mock.calls[0]?.[0];

    expect(leaseQuery?.where).toMatchObject({
      organizationId: 'org-1',
      unit: { property: { archivedAt: null } },
    });
    expect(leaseQuery?.include).toMatchObject({
      charges: { where: { organizationId: 'org-1' } },
      payments: { where: { organizationId: 'org-1' } },
      events: { where: { organizationId: 'org-1' } },
    });
    expect(vi.mocked(client.unit.findMany).mock.calls[0]?.[0]?.where).toMatchObject({
      organizationId: 'org-1', property: { archivedAt: null },
    });
    expect(vi.mocked(client.application.count).mock.calls[0]?.[0]?.where).toMatchObject({
      organizationId: 'org-1',
    });
    expect(maintenanceBoard).toHaveBeenCalledWith('org-1');
    expect(dashboard).toMatchObject({
      unitsOccupied: 2,
      unitsTotal: 4,
      occupancyPercent: 50,
      propertyCount: 1,
      openApplications: 2,
      openMaintenanceRequests: 2,
      urgentMaintenanceRequests: 1,
      expiringLeases: [{ id: 'seed-lease-maple-11', tenantName: 'Alex Rivera', propertyName: 'Maple Court' }],
    });
    expect(dashboard.collection.at(-1)).toMatchObject({
      dueCents: 185_000,
      collectedCents: 185_000,
    });
    expect(dashboard.activity.map((item) => item.title)).toContain('New rental application');
  });
});
