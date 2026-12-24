import type { PlannedLease, PlannedTenant, PlannedUnit } from './plan';

/** How far a home is on its way to new tenants, or a lease to the next one, given out in turn. */
const FILL = ['applied', 'chosen', 'lease', 'moving', 'listed'] as const;
const RENEW = ['ending', 'offered', 'lease', 'renewed', 'agreed'] as const;
export type NextStep = (typeof FILL)[number] | (typeof RENEW)[number];

export type PlannedOffer = {
  /** The lease that ends. */
  leaseId: string;
  rentCents: number;
  endDate: Date;
  agreed: boolean;
};

type Plan = { units: PlannedUnit[]; leases: PlannedLease[]; tenants: PlannedTenant[] };

/**
 * The plan has a draft for every lease that starts in the next months. Here most of them go a step
 * back or further, so that each step has somebody at it.
 */
export function planNext<Whole extends Plan>(plan: Whole) {
  const { leases, tenants } = plan;
  const drafts = leases.filter(({ status }) => status === 'DRAFT');
  const current = new Map(
    leases.filter(({ status }) => status === 'ACTIVE').map((lease) => [lease.unitId, lease]),
  );
  const renews = (lease: PlannedLease) => lease.renewal && current.has(lease.unitId);
  const steps = new Map<string, NextStep>();
  // Those that stand empty come first.
  drafts
    .filter((lease) => !renews(lease))
    .sort((a, b) => Number(current.has(a.unitId)) - Number(current.has(b.unitId)))
    .forEach(({ unitId }, index) => steps.set(unitId, FILL[index % FILL.length]!));
  drafts
    .filter(renews)
    .forEach(({ unitId }, index) => steps.set(unitId, RENEW[index % RENEW.length]!));

  const kept = leases.flatMap((lease): PlannedLease[] => {
    if (lease.status !== 'DRAFT') return [lease];
    const step = steps.get(lease.unitId);
    if (step === 'lease') return [lease];
    return step === 'moving' || step === 'renewed' ? [{ ...lease, status: 'ACTIVE' }] : [];
  });
  const people = new Set(kept.map(({ tenantId }) => tenantId));
  return {
    ...plan,
    leases: kept,
    tenants: tenants.filter(({ id }) => people.has(id)),
    steps,
    offers: drafts.filter(renews).flatMap((lease): PlannedOffer[] => {
      const step = steps.get(lease.unitId);
      if (step !== 'offered' && step !== 'agreed') return [];
      const { rentCents, endDate } = lease;
      const { id: leaseId } = current.get(lease.unitId)!;
      return [{ leaseId, rentCents, endDate, agreed: step === 'agreed' }];
    }),
    /** Leases whose tenants have said that they go. */
    leaving: new Set(
      drafts.flatMap((lease) => (renews(lease) ? [] : (current.get(lease.unitId)?.id ?? []))),
    ),
  };
}
