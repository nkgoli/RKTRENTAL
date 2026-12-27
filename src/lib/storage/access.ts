import { AREAS, may, type Area } from '@/lib/auth/areas';
import { buildLeaseAccessWhere, signedBy } from '@/lib/auth/policy';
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
  /** A tenant sees what is in a conversation of theirs. */
  messageExists(input: Omit<Who, 'ownerId'> & { messageId: string }): Promise<boolean>;
  /** Whether a file is part of what a tenant has signed: that stays theirs when they move out. */
  signedFileExists(input: {
    documentId: string;
    organizationId: string;
    tenantId: string;
  }): Promise<boolean>;
  /** A tenant sees the rules of their home, and an owner those of what they own. */
  ruleExists(input: Who & { ruleId: string }): Promise<boolean>;
}
type Who = { organizationId: string; tenantId?: string; ownerId?: string };

/** Where a helper adds files, arranges them and takes them away. */
const KEPT_BY: Record<FileTarget['kind'], readonly Area[]> = {
  lease: ['LEASING'],
  property: ['LEASING', 'REPAIRS'],
  unit: ['LEASING', 'REPAIRS'],
  expense: ['MONEY'],
  deduction: ['MONEY'],
  condition: AREAS,
  message: ['LEASING'],
  rule: ['LEASING'],
};
export const keepsFiles = (actor: FileActor, at: FileTarget['kind']): boolean =>
  actor.role !== 'HELPER' || may(actor, ...KEPT_BY[at]);

/** Whose work a file belongs to. What a home looks like, everybody on the team sees. */
function areasOf(doc: StoredDocument): readonly Area[] {
  if (doc.expenseId || doc.depositDeductionId || doc.depositLetterOf) return ['MONEY'];
  if (doc.maintenancePhoto) return ['REPAIRS'];
  if (doc.conditionEntryId) return AREAS;
  if (doc.messageId || doc.houseRuleId) return ['LEASING'];
  return doc.leaseId || doc.kind !== 'PHOTO' ? ['LEASING'] : AREAS;
}

/** What is never theirs to see, although others at the same place are. */
const keptFrom = (actor: FileActor, doc: StoredDocument): boolean =>
  actor.role === 'HELPER'
    ? !may(actor, ...areasOf(doc))
    : // Documents are attached to a shared lease, so ID files cannot be safely exposed to
      // co-tenants until the schema records which tenant uploaded each one.
      actor.role === 'TENANT' && doc.kind === 'ID';
/** What isn't listed for somebody. An addendum that was left out is no part of their lease any more. */
export const hiddenFrom = (actor: FileActor, doc: StoredDocument): boolean =>
  keptFrom(actor, doc) || (actor.role === 'TENANT' && Boolean(doc.leftOutAt));

/** Pure rule over a TargetLookup — the unit-tested core. */
export function createFileAccess(lookup: TargetLookup): FileAccess {
  async function isTheirs(actor: FileActor, target: FileTarget): Promise<boolean> {
    if (['MANAGER', 'HELPER', 'OWNER'].includes(actor.role)) {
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
      // What a tenant and whoever manages their home write to each other isn't the owner's.
      if (target.kind === 'message')
        return (
          !ownerId &&
          lookup.messageExists({ messageId: target.id, organizationId: actor.organizationId })
        );
      if (target.kind === 'rule')
        return lookup.ruleExists({
          ruleId: target.id,
          organizationId: actor.organizationId,
          ownerId,
        });
      return lookup.unitExists({ unitId: target.id, organizationId: actor.organizationId, ownerId });
    }
    if (actor.role === 'TENANT') {
      // Tenants: only files of their own lease and its rules, of how they moved in and out, and what
      // was sent to them.
      const { organizationId, tenantId } = actor;
      if (!tenantId) return false;
      if (target.kind === 'condition')
        return lookup.conditionExists({ entryId: target.id, organizationId, tenantId });
      if (target.kind === 'deduction')
        return lookup.deductionExists({ deductionId: target.id, organizationId, tenantId });
      if (target.kind === 'message')
        return lookup.messageExists({ messageId: target.id, organizationId, tenantId });
      if (target.kind === 'rule')
        return lookup.ruleExists({ ruleId: target.id, organizationId, tenantId });
      if (target.kind !== 'lease') return false;
      return lookup.leaseExists({
        leaseId: target.id,
        organizationId: actor.organizationId,
        tenantId: actor.tenantId,
      });
    }
    return false; // ADMIN and unknown roles get no file access, matching the lease API.
  }
  const isSigned = async (
    { role, organizationId, tenantId }: FileActor,
    { id: documentId, agreementFiles }: StoredDocument,
  ) =>
    role === 'TENANT' &&
    Boolean(tenantId && agreementFiles?.length) &&
    lookup.signedFileExists({ documentId, organizationId, tenantId: tenantId! });
  return {
    async canAccessTarget(actor, target) {
      return keepsFiles(actor, target.kind) && isTheirs(actor, target);
    },
    async canAccessDocument(actor, doc) {
      if (doc.organizationId !== actor.organizationId || keptFrom(actor, doc)) return false;
      // What they signed with an earlier version stays open to them.
      if (hiddenFrom(actor, doc)) return isSigned(actor, doc);
      if (doc.leaseId)
        return (
          (await isTheirs(actor, { kind: 'lease', id: doc.leaseId })) || (await isSigned(actor, doc))
        );
      if (doc.propertyId) return isTheirs(actor, { kind: 'property', id: doc.propertyId });
      if (doc.unitId) return isTheirs(actor, { kind: 'unit', id: doc.unitId });
      if (doc.expenseId) return isTheirs(actor, { kind: 'expense', id: doc.expenseId });
      if (doc.conditionEntryId)
        return isTheirs(actor, { kind: 'condition', id: doc.conditionEntryId });
      if (doc.depositDeductionId)
        return isTheirs(actor, { kind: 'deduction', id: doc.depositDeductionId });
      if (doc.messageId) return isTheirs(actor, { kind: 'message', id: doc.messageId });
      if (doc.houseRuleId) return isTheirs(actor, { kind: 'rule', id: doc.houseRuleId });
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
    async messageExists({ messageId, organizationId, tenantId }) {
      return (
        (await db.message.count({
          where: {
            id: messageId,
            organizationId,
            ...(tenantId
              ? { places: { some: { conversation: { tenants: { some: { tenantId } } } } } }
              : {}),
          },
        })) > 0
      );
    },
    async signedFileExists({ documentId, organizationId, tenantId }) {
      return (
        (await db.leaseAgreementFile.findFirst({
          where: { documentId, organizationId, agreement: signedBy(tenantId) },
          select: { id: true },
        })) !== null
      );
    },
    async ruleExists({ ruleId, organizationId, tenantId, ownerId }) {
      const { mayRead } = await import('@/lib/rules/readers');
      return mayRead(db, { organizationId, tenantId, ownerId }, ruleId);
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
