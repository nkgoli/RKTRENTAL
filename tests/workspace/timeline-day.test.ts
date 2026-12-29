import { expect, it, vi } from 'vitest';

const day = (date: string) => new Date(`${date}T00:00:00.000Z`);
vi.mock('@/lib/db/client', () => ({
  db: {
    unit: { findMany: async () => [{ id: 'u1', number: '4B', isImplicit: false }] },
    lease: {
      findMany: async () => [
        {
          ...{ id: 'l1', unitId: 'u1', status: 'ACTIVE', term: 'FIXED', monthlyRent: '1850' },
          ...{ startDate: day('2026-01-01'), endDate: day('2026-12-29') },
          ...{ moveOutDate: null, monthlyFrom: null, tenants: [] },
        },
      ],
    },
  },
}));

import { leaseTiming } from '@/lib/workspace/timeline';
import { loadWorkspaceTimeline } from '@/lib/workspace/timeline-data';

it('counts from the day it is where somebody reads', async () => {
  const seen = async (zone?: string) => {
    const now = new Date('2026-12-30T02:00:00Z');
    const { today, rows } = await loadWorkspaceTimeline('org', { propertyId: 'p1' }, now, zone);
    const { kind, start, end } = rows[0].segments[0];
    return [today.toISOString(), kind, leaseTiming(kind, start, end, today)];
  };
  // Which lease runs goes by the day in UTC for everybody.
  expect(await seen('America/Chicago')).toEqual([
    ...['2026-12-29T00:00:00.000Z', 'past', 'Ended today'],
  ]);
  expect(await seen()).toEqual(['2026-12-30T00:00:00.000Z', 'past', 'Ended yesterday']);
});
