import { describe, expect, it } from 'vitest';
import { planConditions } from './condition';
import { hueOf } from './looks';
import { planNext } from './next';
import { planPortfolio } from './plan';

const DAY_MS = 86_400_000;

describe('sample condition reports', () => {
  it('are of the last to move in and the next to leave, whatever day it is', () => {
    let leaving = 0;
    for (const day of ['2026-10-01', '2026-10-02', '2026-10-16', '2026-12-26', '2027-02-28']) {
      const now = new Date(`${day}T12:00:00.000Z`);
      const plan = planNext(planPortfolio(42, now));
      const planned = planConditions(plan, now, hueOf);
      expect(planConditions(plan, now, hueOf)).toEqual(planned);
      const movedIn = planned.filter(({ at }) => at === 'MOVE_IN');
      expect(movedIn).toHaveLength(6);
      // The tenant still has to confirm the newest one.
      expect(movedIn.map(({ confirmed }) => confirmed.join())).toEqual([
        'LANDLORD',
        ...Array.from({ length: 5 }, () => 'LANDLORD,TENANT'),
      ]);
      expect(new Set(movedIn.map(({ leaseId }) => leaseId)).size).toBe(6);
      for (const { leaseId, on, at, confirmed } of planned) {
        expect(on.getTime()).toBeLessThan(now.getTime());
        const lease = plan.leases.find(({ id }) => id === leaseId)!;
        expect(lease.status).toBe('ACTIVE');
        if (at === 'MOVE_IN') {
          expect(on.getTime() - lease.startDate.getTime()).toBeLessThan(2 * DAY_MS);
          continue;
        }
        leaving++;
        expect(plan.leaving.has(leaseId)).toBe(true);
        expect(confirmed).toEqual(['TENANT']);
      }
    }
    expect(leaving).toBeGreaterThan(0);
  });
});
