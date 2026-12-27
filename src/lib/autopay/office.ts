import type { PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import type { Autopay } from '@/lib/homes/types';
import { monthKey, type Cents } from '@/lib/ledger/core';
import { providerOf, works } from '@/lib/payments/provider';
import type { PaymentsProvider } from '@/lib/providers/types';
import { daysAfter, takenOn } from './plan';
import { leaseAutopays, openRent, workingTurns } from './store';

/** What a manager sees of autopay: whose rent is going to pay itself, and whose didn't. */

/** Somebody who has it on, for the home that they rent. */
export type TenantAutopay = {
  tenantId: string;
  unitId: string;
  /** What it is going to take, the next one first. Empty while it is paused. */
  next: { leaseId: string; on: Date; dueDate: Date; cents: Cents }[];
  /** The rent it couldn't get, for as long as that is open. */
  failed: { leaseId: string; dueDate: Date }[];
  /**
   * Nobody takes payments any more, or not for this lease, or the method doesn't work: until that
   * changes, it takes nothing.
   */
  paused: boolean;
};

/** Far enough for the next rent of every lease that has begun. */
const AHEAD_DAYS = 62;
/** Rent that has been open for longer is what the ledger is about, and not autopay. */
const FAILED_DAYS = 45;

/** Of all the landlord's tenants, or of those on some leases. */
export async function tenantAutopays(
  organizationId: string,
  now: Date,
  {
    client = db,
    leaseIds,
    provider: given,
  }: { client?: PrismaClient; leaseIds?: string[]; provider?: PaymentsProvider } = {},
): Promise<TenantAutopay[]> {
  const leases = await leaseAutopays(client, organizationId, {
    now,
    until: daysAfter(now, AHEAD_DAYS),
    leaseIds,
  });
  const rules = leases.flatMap(({ unitId, ...lease }) =>
    lease.rules.map(({ id, tenantId, saved }) => ({ id, tenantId, unitId, saved })),
  );
  const isOff = (id: string) =>
    leases.every((lease) => lease.onlineOff || lease.rules.every((rule) => rule.id !== id));
  if (!rules.length) return [];
  const [provider, misses] = await Promise.all([
    providerOf(organizationId, { client, provider: given }),
    client.autopayRun.findMany({
      where: {
        organizationId,
        autopayId: { in: rules.map(({ id }) => id) },
        dueDate: { gte: daysAfter(now, -FAILED_DAYS) },
        OR: [{ status: 'MISSED' }, { payment: { status: 'FAILED' } }],
      },
      select: { autopayId: true, leaseId: true, dueDate: true },
      orderBy: { dueDate: 'asc' },
    }),
  ]);
  const open = misses.filter(({ leaseId, dueDate }) => {
    const lease = leases.find((one) => one.leaseId === leaseId);
    // Where they take no online payments themselves, that is nothing to look into.
    return lease && !lease.onlineOff && openRent(lease, dueDate) > 0;
  });
  // It is one for the home, whatever lease the rent is on.
  return [...new Map(rules.map((rule) => [rule.id, rule])).values()].map(
    ({ id, tenantId, unitId, saved }) => ({
      tenantId,
      unitId,
      next: leases
        .flatMap((lease) => workingTurns(lease, provider))
        .filter(({ autopayId, cents }) => autopayId === id && cents > 0)
        .sort(
          (a, b) => a.on.getTime() - b.on.getTime() || a.dueDate.getTime() - b.dueDate.getTime(),
        )
        .map((turn) => ({
          leaseId: turn.leaseId,
          on: takenOn(turn, now),
          dueDate: turn.dueDate,
          cents: turn.cents,
        })),
      failed: open
        .filter(({ autopayId }) => autopayId === id)
        .map(({ leaseId, dueDate }) => ({ leaseId, dueDate })),
      paused: isOff(id) || !works(saved, provider),
    }),
  );
}

/** One of them in short: what it does next, or that it needs a look. */
export const inShort = ({ tenantId, next: [next], failed, paused }: TenantAutopay): Autopay => ({
  person: tenantId,
  next: next ? { on: next.on.toISOString().slice(0, 10), cents: next.cents } : null,
  trouble: failed.length ? 'failed' : paused ? 'paused' : null,
});

/** What it does about a month's rent on a lease: the day on which it pays, or that it couldn't. */
export function forMonth(
  autopays: readonly TenantAutopay[],
  leaseId: string,
  month: string,
): Date | 'failed' | null {
  const its = <T extends { leaseId: string; dueDate: Date }>(rents: T[]) =>
    rents.filter((one) => one.leaseId === leaseId && monthKey(one.dueDate) === month);
  if (autopays.some(({ failed }) => its(failed).length)) return 'failed';
  const days = autopays.flatMap(({ next }) => its(next).map(({ on }) => on.getTime()));
  return days.length ? new Date(Math.min(...days)) : null;
}
