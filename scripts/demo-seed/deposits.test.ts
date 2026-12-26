import { describe, expect, it } from 'vitest';
import { planDeposits } from './deposits';
import { hueOf } from './looks';
import { planNext } from './next';
import { planPortfolio } from './plan';

const DAY_MS = 86_400_000;

describe('sample deposit statements', () => {
  it('are of the last to leave, and are sent in time, whatever day it is', () => {
    let open = 0;
    for (const day of ['2026-10-01', '2026-10-05', '2026-10-31', '2026-12-26', '2027-02-28']) {
      const now = new Date(`${day}T12:00:00.000Z`);
      const plan = planNext(planPortfolio(42, now));
      const planned = planDeposits(plan, now, hueOf);
      expect(planDeposits(plan, now, hueOf)).toEqual(planned);
      expect(planned.length).toBeGreaterThan(2);
      expect(planned.some(({ sent }) => sent)).toBe(true);
      // One check after another.
      const checks = planned
        .flatMap(({ sent }) => sent ?? [])
        .sort((a, b) => a.on.getTime() - b.on.getTime())
        .map(({ checkNumber }) => Number(checkNumber));
      expect(checks).toEqual([...new Set(checks)].sort((a, b) => a - b));
      for (const { leaseId, began, sent, conditions, repairs } of planned) {
        const lease = plan.leases.find(({ id }) => id === leaseId)!;
        expect(lease.status).toBe('ENDED');
        // They are gone: the next lease of the home is not theirs.
        const next = plan.leases.find(
          ({ unitId, cycle }) => unitId === lease.unitId && cycle === lease.cycle + 1,
        );
        expect(next?.renewal ?? false).toBe(false);
        expect(next?.tenantId).not.toBe(lease.tenantId);
        const days = (date: Date) => (date.getTime() - lease.endDate.getTime()) / DAY_MS;
        expect(new Set(repairs).size).toBe(repairs.length);
        expect(began.getTime()).toBeLessThan(now.getTime());
        for (const { at, on } of conditions) {
          expect(on.getTime()).toBeLessThan(began.getTime());
          if (at === 'MOVE_OUT') expect(days(on)).toBeGreaterThan(0);
        }
        if (sent) {
          expect(sent.on.getTime()).toBeLessThan(now.getTime());
          expect(sent.on.getTime()).toBeGreaterThan(began.getTime());
          expect(days(sent.on)).toBeLessThan(30);
        } else {
          open++;
          expect(days(now)).toBeLessThan(31);
        }
      }
    }
    expect(open).toBeGreaterThan(0);
  });
});
