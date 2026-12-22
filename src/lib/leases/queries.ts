import type { PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { isMonthToMonth } from '@/lib/lease-create/lease-terms';
import { isPastLease, nextLeases } from './current';
import { unitScopeWhere, type ScopeFilter } from '@/lib/workspace/scope';

export const leaseInclude = {
  unit: { include: { property: true } },
  tenants: { include: { tenant: true } },
  // A draft that was sent before keeps that record, so it can't be deleted.
  _count: { select: { agreements: true } },
} as const;

export function leasesDb(organizationId: string, client: PrismaClient = db, now = new Date()) {
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const in60 = new Date(today.getTime() + 60 * 86_400_000);
  return {
    async list(scope: ScopeFilter = {}) {
      const leases = await client.lease.findMany({
        where: { organizationId, ...unitScopeWhere(scope) },
        include: leaseInclude,
        orderBy: [{ endDate: 'asc' }, { createdAt: 'desc' }],
      });
      const next = nextLeases(leases);
      const past = leases.filter((l) => isPastLease(l, next.get(l.id), today));
      const active = leases.filter((l) => l.status === 'ACTIVE' && !past.includes(l));
      return {
        leases,
        counts: {
          active: active.length,
          expiring: active.filter((l) => l.endDate >= today && l.endDate <= in60 && !next.has(l.id))
            .length,
          drafts: leases.filter((l) => l.status === 'DRAFT').length,
          ended: past.length,
          awaiting: active.filter((l) => l.eSignStatus !== 'SIGNED').length,
        },
        today,
        in60,
      };
    },
    /** Which of these leases have no end. Their wording says so, and it is too much to list with. */
    async openEnded(ids: string[]): Promise<Set<string>> {
      if (!ids.length) return new Set();
      const written = await client.lease.findMany({
        where: { organizationId, id: { in: ids } },
        select: { id: true, termsSnapshot: true, draft: { select: { data: true } } },
      });
      return new Set(written.filter(isMonthToMonth).map(({ id }) => id));
    },
    /** The active lease that takes over this one's home: its renewal, or the next tenant's. */
    next(lease: { unitId: string; startDate: Date }) {
      return client.lease.findFirst({
        where: {
          organizationId,
          unitId: lease.unitId,
          status: 'ACTIVE',
          startDate: { gt: lease.startDate },
        },
        orderBy: { startDate: 'asc' },
        select: { id: true, startDate: true },
      });
    },
    detail(id: string) {
      return client.lease.findFirst({
        where: { id, organizationId },
        include: {
          ...leaseInclude,
          documents: {
            orderBy: { createdAt: 'desc' },
            include: { _count: { select: { agreementFiles: true } } },
          },
          charges: { orderBy: { dueDate: 'desc' } },
          payments: { orderBy: { createdAt: 'desc' } },
          events: { orderBy: { createdAt: 'desc' }, include: { tenant: true } },
        },
      });
    },
    async formOptions() {
      const [units, tenants] = await Promise.all([
        client.unit.findMany({
          where: { organizationId, status: { not: 'ARCHIVED' }, property: { archivedAt: null } },
          include: { property: true },
          orderBy: [{ property: { name: 'asc' } }, { number: 'asc' }],
        }),
        client.tenant.findMany({ where: { organizationId }, orderBy: { name: 'asc' } }),
      ]);
      return { units, tenants };
    },
  };
}

export type LeaseListItem = Awaited<
  ReturnType<ReturnType<typeof leasesDb>['list']>
>['leases'][number];
export type LeaseDetail = NonNullable<Awaited<ReturnType<ReturnType<typeof leasesDb>['detail']>>>;
