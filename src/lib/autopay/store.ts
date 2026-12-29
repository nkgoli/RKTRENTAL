import type { Prisma, PrismaClient } from '@prisma/client';
import { homeName } from '@/lib/homes/plan';
import { agreementText } from '@/lib/leases/core';
import { activeLeases, currentLease, isTakenOver } from '@/lib/leases/current';
import {
  computeBalance,
  highestRent,
  onItsWay,
  rentTerms,
  toCents,
  type Cents,
} from '@/lib/ledger/core';
import { works } from '@/lib/payments/provider';
import type { PaymentsProvider } from '@/lib/providers/types';
import type { PayMethodType } from '@/lib/tenant-pay/core';
import {
  homeLeases,
  inForce,
  rentSchedule,
  toLedgerCharge,
  toLedgerPayment,
} from '@/lib/ledger/store';
import {
  daysAfter,
  planAutopay,
  type AutopayLedger,
  type AutopayRule,
  type AutopayTurn,
} from './plan';

export type Reader = PrismaClient | Prisma.TransactionClient;

/** A home that a tenant pays rent for. */
export type RentedHome = {
  unitId: string;
  /** "Cedar Row 6" */
  name: string;
  /** The state that it is in. */
  state: string;
  /** The lease that counts today. */
  leaseId: string;
  /** This one and the next, where there is one. */
  leaseIds: string[];
  /** When the last of them starts. */
  startsOn: Date;
  /** How many are on it. */
  people: number;
  /** For a month, and the highest where that changes. */
  rentCents: Cents;
  /** The landlord takes no online payments for it. */
  onlineOff: boolean;
};

export async function rentedHomes(
  client: Reader,
  organizationId: string,
  tenantId: string,
  now: Date,
): Promise<RentedHome[]> {
  const leases = await client.lease.findMany({
    where: { organizationId, status: 'ACTIVE', tenants: { some: { tenantId } }, ...inForce },
    select: {
      id: true,
      unitId: true,
      startDate: true,
      endDate: true,
      term: true,
      monthlyRent: true,
      rentDueDay: true,
      rentSteps: true,
      rentExtras: true,
      onlineOff: true,
      tenants: { select: { tenantId: true } },
      unit: {
        select: {
          number: true,
          isImplicit: true,
          propertyId: true,
          property: { select: { name: true, state: true } },
          leases: activeLeases,
        },
      },
    },
    orderBy: [{ startDate: 'asc' }, { id: 'asc' }],
  });
  const running = leases.filter((lease) => !isTakenOver(lease, now));
  return [...Map.groupBy(running, ({ unitId }) => unitId)].map(([unitId, own]) => {
    const lease = currentLease(own, now)!;
    return {
      unitId,
      name: homeName(lease.unit),
      state: lease.unit.property.state,
      leaseId: lease.id,
      leaseIds: own.map(({ id }) => id),
      startsOn: own.at(-1)!.startDate,
      people: Math.max(...own.map(({ tenants }) => tenants.length)),
      rentCents: Math.max(...own.map((lease) => highestRent(rentTerms(lease), now))),
      onlineOff: lease.onlineOff,
    };
  });
}

export type AutopayMethod = {
  id: string;
  type: PayMethodType;
  last4: string | null;
  funding: string | null;
};

/** A lease with the autopay of its tenants, and what that takes. */
export type LeaseAutopay = AutopayLedger & {
  leaseId: string;
  unitId: string;
  /** The landlord takes no online payments for it: until that changes, nothing is taken. */
  onlineOff: boolean;
  rules: (AutopayRule & { method: AutopayMethod; saved: Saved })[];
  turns: AutopayTurn[];
};
/** Where the method is saved, and whether it still works. */
type Saved = Parameters<typeof works>[0];

/** The turns that can be taken: none with a method that doesn't work, or while nobody takes payments. */
export const workingTurns = (
  { rules, turns, onlineOff }: Pick<LeaseAutopay, 'rules' | 'turns' | 'onlineOff'>,
  provider: PaymentsProvider | null,
): AutopayTurn[] =>
  onlineOff
    ? []
    : turns.filter(({ autopayId }) =>
        rules.some(({ id, saved }) => id === autopayId && works(saved, provider)),
      );

/** What is open of the rent up to a due day. Money on its way counts as paid. */
export const openRent = ({ charges, payments }: AutopayLedger, dueDate: Date): Cents =>
  computeBalance(charges, onItsWay(payments)).allocations.reduce(
    (sum, { charge, outstandingCents }) =>
      charge.kind === 'RENT' && charge.dueDate <= dueDate ? sum + outstandingCents : sum,
    0,
  );

export const methodOf = (row: {
  id: string;
  type: string;
  last4: string | null;
  funding: string | null;
}): AutopayMethod => ({
  id: row.id,
  type: row.type === 'card' ? 'card' : 'ach',
  last4: row.last4,
  funding: row.funding,
});

/** What was taken longer ago has nothing to do with rent that is still to be looked at, however late. */
const RUNS_SINCE_DAYS = 400;

/**
 * Every lease that somebody has autopay on for, with what it takes until a day. Of the leases that are
 * asked for, also those without.
 */
export async function leaseAutopays(
  client: Reader,
  organizationId: string,
  { now, until, leaseIds }: { now: Date; until: Date; leaseIds?: string[] },
): Promise<LeaseAutopay[]> {
  const autopays = await client.autopay.findMany({
    where: {
      organizationId,
      stoppedAt: null,
      ...(leaseIds && { unit: { leases: { some: { id: { in: leaseIds } } } } }),
    },
    include: {
      runs: {
        where: { dueDate: { gte: daysAfter(now, -RUNS_SINCE_DAYS) } },
        select: { leaseId: true, dueDate: true },
      },
      paymentMethod: true,
    },
    orderBy: { id: 'asc' },
  });
  if (!autopays.length && !leaseIds) return [];
  const leases = await client.lease.findMany({
    where: {
      organizationId,
      status: 'ACTIVE',
      ...(leaseIds
        ? { id: { in: leaseIds } }
        : {
            unitId: { in: autopays.map(({ unitId }) => unitId) },
            tenants: { some: { tenantId: { in: autopays.map(({ tenantId }) => tenantId) } } },
          }),
      ...inForce,
    },
    omit: agreementText,
    include: {
      unit: { select: { leases: homeLeases } },
      tenants: { select: { tenantId: true } },
      charges: true,
      payments: true,
    },
    orderBy: [{ startDate: 'asc' }, { id: 'asc' }],
  });
  return leases.flatMap((lease) => {
    const rules = autopays
      .filter(
        ({ unitId, tenantId }) =>
          unitId === lease.unitId && lease.tenants.some((entry) => entry.tenantId === tenantId),
      )
      .map(({ share, upTo, runs, paymentMethod, ...autopay }) => ({
        id: autopay.id,
        tenantId: autopay.tenantId,
        since: autopay.since,
        daysBefore: autopay.daysBefore,
        shareCents: share && toCents(share),
        upToCents: toCents(upTo),
        method: methodOf(paymentMethod),
        saved: paymentMethod,
        done: new Set(
          runs.flatMap(({ leaseId, dueDate }) => (leaseId === lease.id ? dueDate.getTime() : [])),
        ),
      }));
    if (!rules.length && !leaseIds) return [];
    const ledger = {
      terms: rentSchedule(lease),
      charges: lease.charges.map(toLedgerCharge),
      payments: lease.payments.map(toLedgerPayment),
    };
    const turns = planAutopay(ledger, rules, { now, until });
    const { id: leaseId, unitId, onlineOff } = lease;
    return [{ leaseId, unitId, onlineOff, ...ledger, rules, turns }];
  });
}
