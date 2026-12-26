import { buildLeaseAccessWhere } from '@/lib/auth/policy';
import type { FileActor, FileTarget, StoredDocument } from './types';
import { forbiddenError } from './types';

/**
 * Small access interface wired to the parallel auth helpers.
 * Tests inject a stub implementation (see tests/storage); production uses
 * PrismaFileAccess below, which reuses buildLeaseAccessWhere for leases.
 */
export interface FileAccess {
  canAccessTarget(actor: FileActor, target: FileTarget): Promise<boolean>;
  canAccessDocument(actor: FileActor, doc: StoredDocument): Promise<boolean>;
}
export async function assertTargetAccess(a: FileAccess, actor: FileActor, t: FileTarget) {
  if (!(await a.canAccessTarget(actor, t))) throw forbiddenError();
}
export async function assertDocumentAccess(a: FileAccess, actor: FileActor, d: StoredDocument) {
  if (!(await a.canAccessDocument(actor, d))) throw forbiddenError();
}

export interface TargetLookup {
  leaseExists(input: {
    leaseId: string;
    organizationId: string;
    tenantId?: string;
    ownerId?: string;
  }): Promise<boolean>;
  propertyExists(input: { propertyId: string; organizationId: string; ownerId?: string }): Promise<boolean>;
  unitExists(input: { unitId: string; organizationId: string; ownerId?: string }): Promise<boolean>;
  expenseExists(input: { expenseId: string; organizationId: string; ownerId?: string }): Promise<boolean>;
  /** A tenant sees what their own home was like. */
  conditionExists(input: Who & { entryId: string }): Promise<boolean>;
  /** A tenant sees what their deposit paid for once they are told. */
  deductionExists(input: Who & { deductionId: string }): Promise<boolean>;
}
type Who = { organizationId: string; tenantId?: string; ownerId?: string };

/** Pure rule over a TargetLookup — the unit-tested core. */
export function createFileAccess(lookup: TargetLookup): FileAccess {
  async function canAccessTarget(actor: FileActor, target: FileTarget): Promise<boolean> {
    if (actor.role === 'MANAGER' || actor.role === 'OWNER') {
      if (actor.role === 'OWNER' && !actor.subjectId) return false;
      const ownerId = actor.role === 'OWNER' ? actor.subjectId : undefined;
      if (target.kind === 'lease')
        return lookup.leaseExists({
          leaseId: target.id,
          organizationId: actor.organizationId,
          ownerId,
        });
      if (target.kind === 'property')
        return lookup.propertyExists({
          propertyId: target.id,
          organizationId: actor.organizationId,
          ownerId,
        });
      if (target.kind === 'expense')
        return lookup.expenseExists({
          expenseId: target.id,
          organizationId: actor.organizationId,
          ownerId,
        });
      if (target.kind === 'condition')
        return lookup.conditionExists({
          entryId: target.id,
          organizationId: actor.organizationId,
          ownerId,
        });
      if (target.kind === 'deduction')
        return lookup.deductionExists({
          deductionId: target.id,
          organizationId: actor.organizationId,
          ownerId,
        });
      return lookup.unitExists({ unitId: target.id, organizationId: actor.organizationId, ownerId });
    }
    if (actor.role === 'TENANT') {
      // Tenants: only files of their own lease, and of how they moved in and out.
      const { organizationId, tenantId } = actor;
      if (!tenantId) return false;
      if (target.kind === 'condition')
        return lookup.conditionExists({ entryId: target.id, organizationId, tenantId });
      if (target.kind === 'deduction')
        return lookup.deductionExists({ deductionId: target.id, organizationId, tenantId });
      if (target.kind !== 'lease') return false;
      return lookup.leaseExists({
        leaseId: target.id,
        organizationId: actor.organizationId,
        tenantId: actor.tenantId,
      });
    }
    return false; // ADMIN and unknown roles get no file access, matching the lease API.
  }
  return {
    canAccessTarget,
    async canAccessDocument(actor, doc) {
      if (doc.organizationId !== actor.organizationId) return false;
      // Documents are attached to a shared lease, so ID files cannot be safely exposed to
      // co-tenants until the schema records which tenant uploaded each one.
      if (actor.role === 'TENANT' && doc.kind === 'ID') return false;
      if (doc.leaseId) return canAccessTarget(actor, { kind: 'lease', id: doc.leaseId });
      if (doc.propertyId) return canAccessTarget(actor, { kind: 'property', id: doc.propertyId });
      if (doc.unitId) return canAccessTarget(actor, { kind: 'unit', id: doc.unitId });
      if (doc.expenseId) return canAccessTarget(actor, { kind: 'expense', id: doc.expenseId });
      if (doc.conditionEntryId)
        return canAccessTarget(actor, { kind: 'condition', id: doc.conditionEntryId });
      if (doc.depositDeductionId)
        return canAccessTarget(actor, { kind: 'deduction', id: doc.depositDeductionId });
      return false;
    },
  };
}

/** Production lookup backed by Prisma + the auth policy helper. Lazy db import keeps tests db-free. */
export async function createPrismaFileAccess(): Promise<FileAccess> {
  const { db } = await import('@/lib/db/client');
  const lookup: TargetLookup = {
    async conditionExists({ entryId, organizationId, tenantId, ownerId }) {
      const report = await db.conditionReport.findFirst({
        where: {
          organizationId,
          rooms: { some: { entries: { some: { id: entryId } } } },
          ...(ownerId ? { lease: { unit: { property: { ownerId } } } } : {}),
        },
        select: { leaseId: true, at: true },
      });
      if (!report || !tenantId) return report !== null;
      const { loadStay } = await import('@/lib/leases/tenancy');
      const { mayOpen } = await import('@/lib/condition/store');
      const stay = await loadStay(db, organizationId, report.leaseId);
      return mayOpen({ side: 'TENANT', id: tenantId }, stay, report.at, new Date());
    },
    async deductionExists({ deductionId, organizationId, tenantId, ownerId }) {
      return (
        (await db.depositDeduction.findFirst({
          where: {
            id: deductionId,
            organizationId,
            depositReturn: {
              ...(tenantId
                ? { sentAt: { not: null }, lease: { tenants: { some: { tenantId } } } }
                : {}),
              ...(ownerId ? { lease: { unit: { property: { ownerId } } } } : {}),
            },
          },
          select: { id: true },
        })) !== null
      );
    },
    async leaseExists({ leaseId, organizationId, tenantId, ownerId }) {
      const where = tenantId
        ? buildLeaseAccessWhere({ role: 'TENANT', organizationId, tenantId }, leaseId)
        : ownerId
          ? buildLeaseAccessWhere({ role: 'OWNER', organizationId, subjectId: ownerId }, leaseId)
          : buildLeaseAccessWhere({ role: 'MANAGER', organizationId }, leaseId);
      if (!where) return false;
      return (await db.lease.findFirst({ where, select: { id: true } })) !== null;
    },
    async propertyExists({ propertyId, organizationId, ownerId }) {
      return (
        (await db.property.findFirst({
          where: { id: propertyId, organizationId, ...(ownerId ? { ownerId } : {}) },
          select: { id: true },
        })) !== null
      );
    },
    async unitExists({ unitId, organizationId, ownerId }) {
      return (
        (await db.unit.findFirst({
          where: {
            id: unitId,
            organizationId,
            ...(ownerId ? { property: { ownerId } } : {}),
          },
          select: { id: true },
        })) !== null
      );
    },
    async expenseExists({ expenseId, organizationId, ownerId }) {
      return (
        (await db.expense.findFirst({
          where: {
            id: expenseId,
            organizationId,
            ...(ownerId ? { property: { ownerId } } : {}),
          },
          select: { id: true },
        })) !== null
      );
    },
  };
  return createFileAccess(lookup);
}
