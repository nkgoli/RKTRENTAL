import type { Prisma, PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { isSigned } from '@/lib/esign/types';
import { homeLeases } from '@/lib/ledger/store';
import { withReferences } from '@/lib/storage/change';
import { agreementText } from './core';
import { endsWithin, isPastLease, monthlySince, nextLeases, nextStarts } from './current';
import { unitScopeWhere, type ScopeFilter } from '@/lib/workspace/scope';

export const leaseInclude = {
  unit: { include: { property: true } },
  tenants: { include: { tenant: true } },
  // A draft that was sent before keeps that record, so it can't be deleted. Others take their notes along.
  _count: { select: { agreements: true, notes: true } },
} as const;

/** A lease that ends within so many days is listed as expiring. */
export const EXPIRING_DAYS = 60;
/** From then on, its row offers to renew it. */
export const RENEW_DAYS = 90;

export function leasesDb(organizationId: string, client: PrismaClient = db, now = new Date()) {
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  return {
    async list(scope: ScopeFilter = {}) {
      const leases = await client.lease.findMany({
        where: { organizationId, ...unitScopeWhere(scope) },
        omit: agreementText,
        include: leaseInclude,
        orderBy: [{ endDate: 'asc' }, { createdAt: 'desc' }, { id: 'asc' }],
      });
      const starts = nextStarts(leases);
      // Whoever goes from month to month has no end to wait for, and comes after those who do.
      const monthly = (l: LeaseListItem) => monthlySince(l, today, starts.get(l.id)) !== null;
      leases.sort((a, b) => Number(monthly(a)) - Number(monthly(b)));
      const next = nextLeases(leases);
      const past = leases.filter((l) => isPastLease(l, next.get(l.id), today));
      const active = leases.filter((l) => l.status === 'ACTIVE' && !past.includes(l));
      return {
        leases,
        counts: {
          active: active.length,
          expiring: active.filter((l) => endsWithin(l, EXPIRING_DAYS, today) && !next.has(l.id))
            .length,
          drafts: leases.filter((l) => l.status === 'DRAFT').length,
          ended: past.length,
          awaiting: active.filter((l) => !isSigned(l.eSignStatus)).length,
        },
        today,
      };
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
    /** With `files`, only those of its files. */
    detail(id: string, files: Prisma.DocumentWhereInput = {}) {
      return client.lease.findFirst({
        where: { id, organizationId },
        include: {
          ...leaseInclude,
          unit: { include: { property: true, leases: homeLeases } },
          formerTenants: { include: { tenant: true } },
          documents: {
            where: files,
            orderBy: { createdAt: 'desc' },
            include: withReferences,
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
