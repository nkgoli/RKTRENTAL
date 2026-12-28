import type { Prisma, PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import {
  computeBalance,
  monthKey,
  owedCharges,
  rentStatus,
  type LedgerCharge,
  type LedgerPayment,
} from '@/lib/ledger/core';
import { leaseLedger } from '@/lib/ledger/property-ledger';
import {
  homeLeases,
  leasesBehind,
  leaseTerms,
  toLedgerCharge,
  toLedgerPayment,
} from '@/lib/ledger/store';
import { agreementText } from '@/lib/leases/core';
import {
  activeLeases,
  currentLease,
  endsWithin,
  isTakenOver,
  nextLeases,
} from '@/lib/leases/current';
import { EXPIRING_DAYS } from '@/lib/leases/queries';
import { usable } from '@/lib/payments/methods';
import { providerOf } from '@/lib/payments/provider';
import { withReferences } from '@/lib/storage/change';
import { todayUtc } from './format';
import { ownLeases, whileOn } from './own-leases';
import {
  deriveSetupChecklist,
  deriveStatus,
  matchesStatusFilter,
  type StatusFilter,
  type TenantStatus,
} from './status';

export const PAGE_SIZE = 25;

export type TenantFilters = {
  q?: string;
  propertyId?: string;
  status?: StatusFilter;
  page?: number;
  pageSize?: number;
};

type Owed = { cents: number; late: boolean };

export type TenantRow = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  status: TenantStatus;
  /** Owed on every lease they are on, the ones that are over included. */
  balanceCents: number;
  /** The leases it is owed on. Everyone on a lease owes all of it, so it is counted once in totals. */
  owes: ({ leaseId: string } & Owed)[];
  property: { id: string; name: string; isImplicit: boolean } | null;
  unit: { id: string; number: string } | null;
  /** `monthly`: it goes from month to month, so there is no end date to show. For who left, their day. */
  lease: { id: string; endDate: Date; monthly: boolean } | null;
};

export type TenantStats = {
  activeTenants: number;
  moveIns30: number;
  endingSoon: number;
  /** Owed by the people who rent today. */
  outstandingCents: number;
  owingTenants: number;
  /** Owed by the people who moved out. */
  pastOwedCents: number;
};

/** Where-clause for the tenants list: always scoped to the organization. */
export function buildTenantWhere(
  organizationId: string,
  filters: Pick<TenantFilters, 'q' | 'propertyId'> = {},
): Prisma.TenantWhereInput {
  const where: Prisma.TenantWhereInput = { organizationId };
  const and: Prisma.TenantWhereInput[] = [];
  // Whoever moved out before the others lived there as well.
  const livedIn = (unit: Prisma.UnitWhereInput): Prisma.TenantWhereInput[] => {
    const some = { organizationId, lease: { unit } };
    return [{ leases: { some } }, { formerLeases: { some } }];
  };
  const q = filters.q?.trim();
  if (q) {
    and.push({
      OR: [
        { name: { contains: q, mode: 'insensitive' } },
        { email: { contains: q, mode: 'insensitive' } },
        { phone: { contains: q, mode: 'insensitive' } },
        ...livedIn({ number: { contains: q, mode: 'insensitive' } }),
      ],
    });
  }
  if (filters.propertyId) and.push({ OR: livedIn({ propertyId: filters.propertyId }) });
  if (and.length) where.AND = and;
  return where;
}

type BalanceLease = Parameters<typeof leaseTerms>[0];

/** What is owed on a lease by now, and whether rent of it is late, by the rule that Payments has. */
function owedOn(
  lease: BalanceLease,
  charges: LedgerCharge[],
  payments: LedgerPayment[],
  today: Date,
): Owed {
  const owed = owedCharges(leaseTerms(lease), charges, payments);
  const month = monthKey(today);
  return {
    cents: computeBalance(owed, payments, today).outstandingCents,
    late: rentStatus({ lease, month, charges: owed, payments, asOf: today }).status === 'LATE',
  };
}

/** What is owed on each lease; settled ones are left out. */
async function balancesFor(
  client: PrismaClient,
  organizationId: string,
  leases: BalanceLease[],
  today: Date,
): Promise<Map<string, Owed>> {
  const result = new Map<string, Owed>();
  const byId = new Map(leases.map((lease) => [lease.id, lease]));
  if (!byId.size) return result;
  const open = await leasesBehind(organizationId, { id: { in: [...byId.keys()] } }, today, client);
  if (!open.length) return result;
  const where = { organizationId, leaseId: { in: open } };
  const [charges, payments] = await Promise.all([
    client.charge.findMany({ where }),
    client.payment.findMany({ where }),
  ]);
  for (const id of open) {
    const owed = owedOn(
      byId.get(id)!,
      charges.filter((c) => c.leaseId === id).map(toLedgerCharge),
      payments.filter((p) => p.leaseId === id).map(toLedgerPayment),
      today,
    );
    if (owed.cents > 0) result.set(id, owed);
  }
  return result;
}

/** Adds up what people owe. A lease somebody already counted is not counted again. */
function owedOnce(people: Pick<TenantRow, 'owes'>[], counted: Set<string>): number {
  let total = 0;
  for (const { leaseId, cents } of people.flatMap((person) => person.owes)) {
    if (counted.has(leaseId)) continue;
    counted.add(leaseId);
    total += cents;
  }
  return total;
}

/** What of a lease's ledger is read: all of it, or nothing for somebody who doesn't keep the books. */
const NOTHING = { id: { in: [] as string[] } };

export function organizationTenants(
  organizationId: string,
  client: PrismaClient = db,
  now: Date = new Date(),
  /** Without `money` nobody owes anything, and is late with nothing. */
  { money = true, files = {} }: { money?: boolean; files?: Prisma.DocumentWhereInput } = {},
) {
  if (!organizationId.trim()) throw new Error('organizationId is required');
  const today = todayUtc(now);

  async function loadRows(filters: TenantFilters = {}): Promise<TenantRow[]> {
    const theirs = {
      where: { organizationId },
      include: {
        lease: {
          omit: agreementText,
          include: { unit: { include: { property: true, leases: homeLeases } } },
        },
      },
    } as const;
    const tenants = await client.tenant.findMany({
      where: buildTenantWhere(organizationId, filters),
      orderBy: { name: 'asc' },
      include: { leases: theirs, formerLeases: theirs },
    });
    const balances = await balancesFor(
      client,
      organizationId,
      money
        ? tenants.flatMap((t) => t.leases.map((l) => l.lease)).filter((l) => l.status !== 'DRAFT')
        : [],
      today,
    );

    return tenants.map((tenant) => {
      const leases = ownLeases(tenant, now);
      const current = leases[0] ?? null;
      // What is owed on a lease is for whoever is on it.
      const owes = leases.flatMap(({ id, leftOn }) =>
        balances.has(id) && !leftOn ? [{ leaseId: id, ...balances.get(id)! }] : [],
      );
      const balance = owes.reduce((sum, { cents }) => sum + cents, 0);
      return {
        id: tenant.id,
        name: tenant.name,
        email: tenant.email,
        phone: tenant.phone,
        status: deriveStatus(
          leases.map(({ standing }) => standing),
          owes.some(({ late }) => late),
        ),
        balanceCents: balance,
        owes,
        property: current
          ? {
              id: current.unit.property.id,
              name: current.unit.property.name,
              isImplicit: current.unit.isImplicit,
            }
          : null,
        unit: current ? { id: current.unit.id, number: current.unit.number } : null,
        lease: current && { id: current.id, endDate: current.until, monthly: current.monthly },
      };
    });
  }

  return {
    loadRows,

    async setupRows() {
      const provider = await providerOf(organizationId, { client });
      const leases = await client.lease.findMany({
        where: { organizationId, status: { in: ['ACTIVE', 'DRAFT'] } },
        omit: agreementText,
        include: {
          unit: { include: { property: true, leases: activeLeases } },
          tenants: {
            include: {
              tenant: {
                include: {
                  paymentMethods: {
                    where: provider ? { organizationId, ...usable(provider) } : { id: { in: [] } },
                  },
                  autopays: { where: { organizationId, stoppedAt: null } },
                },
              },
            },
          },
        },
        orderBy: [
          { unit: { property: { name: 'asc' } } },
          { unit: { number: 'asc' } },
          { startDate: 'asc' },
        ],
      });
      return leases.flatMap((lease) => {
        const upcoming = lease.status === 'DRAFT' && lease.startDate > today;
        if (lease.status === 'DRAFT' ? !upcoming : isTakenOver(lease, now)) return [];
        return lease.tenants.map(({ tenant }) => ({
          leaseId: lease.id,
          leaseStatus: lease.status,
          startDate: lease.startDate,
          endDate: lease.endDate,
          property: { id: lease.unit.property.id, name: lease.unit.property.name },
          unit: { id: lease.unit.id, number: lease.unit.number, isImplicit: lease.unit.isImplicit },
          tenant: { id: tenant.id, name: tenant.name, email: tenant.email, phone: tenant.phone },
          /** Null while they can't pay online. */
          checklist:
            provider && !lease.onlineOff ? deriveSetupChecklist(tenant.paymentMethods) : null,
          autopay: tenant.autopays.some(({ unitId }) => unitId === lease.unitId),
        }));
      });
    },

    async list(filters: TenantFilters = {}) {
      const status = filters.status ?? 'all';
      const rows = (await loadRows(filters)).filter((r) => matchesStatusFilter(r.status, status));
      // Of everyone who ever moved out, the few who still owe come first.
      if (status === 'past') rows.sort((a, b) => b.balanceCents - a.balanceCents);
      const page = Math.max(1, Math.floor(filters.page ?? 1));
      const size =
        filters.pageSize === undefined
          ? PAGE_SIZE
          : Math.max(1, Math.min(100, Math.floor(filters.pageSize) || PAGE_SIZE));
      return {
        total: rows.length,
        page,
        rows: rows.slice((page - 1) * size, page * size),
      };
    },

    async stats(): Promise<TenantStats> {
      const rows = await loadRows();
      const ago30 = new Date(today.getTime() - 30 * 86_400_000);
      const active = await client.lease.findMany({
        where: { organizationId, status: 'ACTIVE' },
        select: {
          id: true,
          unitId: true,
          status: true,
          startDate: true,
          endDate: true,
          term: true,
        },
      });
      const next = nextLeases(active);
      const renewals = new Set([...next.values()].map((lease) => lease.id));
      const renting = rows.filter((r) => r.status === 'CURRENT' || r.status === 'LATE');
      const counted = new Set<string>();
      const outstandingCents = owedOnce(renting, counted);
      return {
        activeTenants: renting.length,
        moveIns30: active.filter(
          ({ id, startDate }) => startDate >= ago30 && startDate <= today && !renewals.has(id),
        ).length,
        endingSoon: active.filter(
          (lease) => endsWithin(lease, EXPIRING_DAYS, today) && !next.has(lease.id),
        ).length,
        outstandingCents,
        owingTenants: renting.filter((r) => r.balanceCents > 0).length,
        pastOwedCents: owedOnce(
          rows.filter((r) => r.status === 'PAST'),
          counted,
        ),
      };
    },

    async formOptions() {
      const properties = await client.property.findMany({
        where: { organizationId, archivedAt: null },
        orderBy: { name: 'asc' },
        select: {
          id: true,
          name: true,
          units: {
            where: {
              organizationId,
              status: { not: 'ARCHIVED' },
              leases: { none: { status: { in: ['DRAFT', 'ACTIVE'] } } },
            },
            orderBy: { number: 'asc' },
            select: { id: true, number: true },
          },
        },
      });
      return properties.map((p) => ({ id: p.id, name: p.name, units: p.units }));
    },

    async detail(tenantId: string) {
      const theirs = {
        where: { organizationId },
        include: {
          lease: {
            omit: agreementText,
            include: {
              unit: { include: { property: true, leases: homeLeases } },
              // Repair photos stay on their maintenance request, not in the lease's documents.
              documents: {
                where: { ...files, maintenancePhoto: { is: null } },
                include: withReferences,
                orderBy: { createdAt: 'desc' },
              },
              charges: { where: money ? {} : NOTHING },
              payments: { where: money ? {} : NOTHING, orderBy: { createdAt: 'desc' } },
              tenants: { include: { tenant: true } },
              formerTenants: { include: { tenant: true } },
            },
          },
        },
      } satisfies Prisma.Tenant$leasesArgs & Prisma.Tenant$formerLeasesArgs;
      const tenant = await client.tenant.findFirst({
        where: { id: tenantId, organizationId },
        include: {
          notes: { where: { organizationId }, orderBy: { createdAt: 'desc' } },
          user: { select: { email: true, phone: true, emailNotificationsEnabled: true } },
          leases: theirs,
          formerLeases: theirs,
        },
      });
      if (!tenant) return null;
      const leases = ownLeases(tenant, now).map((lease) => {
        const { payments, balanceCents } = leaseLedger(lease, now);
        return {
          ...lease,
          balanceCents,
          // What was paid while they were on it: the others have paid before them, or after.
          history: payments.filter(({ date }) => !date || whileOn(lease, date)),
        };
      });
      const active = leases.filter(({ standing }) => standing === 'ACTIVE');
      const current = currentLease(active, now);
      const owes = leases
        .filter(({ status, leftOn }) => status !== 'DRAFT' && !leftOn)
        .map((lease) => ({
          lease,
          ...owedOn(
            lease,
            lease.charges.map(toLedgerCharge),
            lease.payments.map(toLedgerPayment),
            today,
          ),
        }))
        .filter(({ cents }) => cents > 0);
      const balance = owes.reduce((sum, { cents }) => sum + cents, 0);
      return {
        tenant,
        leases,
        /** The leases there is something owed on. */
        owes,
        currentLease: current ?? leases[0] ?? null,
        /** The renewal that already follows it. */
        nextLease: (current && nextLeases(active).get(current.id)) ?? null,
        balanceCents: balance,
        status: deriveStatus(
          leases.map(({ standing }) => standing),
          owes.some(({ late }) => late),
        ),
      };
    },
  };
}

export type TenantDetail = NonNullable<
  Awaited<ReturnType<ReturnType<typeof organizationTenants>['detail']>>
>;
