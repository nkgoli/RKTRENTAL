import type { Prisma, PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { recordLeaseEvents } from '@/lib/leases/events';
import { LeaseServiceError, takeOver } from '@/lib/leases/service';
import { keepSettings } from '@/lib/leases/settings';
import { ensureLeaseSetupCharges } from '@/lib/ledger/lease-setup';
import { extrasColumn } from '@/lib/ledger/store';
import { asJson, storedTerms, templateColumns } from './lease-terms';
import type { WizardDraft } from './types';
import { hasOverlap, parseWizardTerms, validateReview } from './validation';

export { LeaseServiceError };

/** Creates leases straight from a finished draft, without the builder's saved steps in between. */

type Tx = Prisma.TransactionClient;

async function lockUnit(tx: Tx, organizationId: string, unitId: string) {
  const { count } = await tx.unit.updateMany({
    where: { id: unitId, organizationId, status: { not: 'ARCHIVED' } },
    data: { updatedAt: new Date() },
  });
  if (!count) throw new LeaseServiceError('Unit not found or archived.', 'unitId');
}

async function assertAvailable(
  tx: Tx,
  organizationId: string,
  unitId: string,
  proposed: { startDate: Date; endDate: Date },
) {
  const active = await tx.lease.findMany({
    where: { organizationId, unitId, status: 'ACTIVE' },
    select: { startDate: true, endDate: true },
  });
  if (hasOverlap(proposed, active))
    throw new LeaseServiceError(
      'This unit already has an active lease during those dates.',
      'startDate',
    );
}

/** Landlord details and wording are the builder's to ask for, and sending checks them again. */
const LATER = ['lessorName', 'lessorAddress', 'lessorEmail', 'agreement', 'blanks', 'conflicts'];

function assertTerms(draft: WizardDraft, isRenewal: boolean, renewalSourceEnd: Date | null = null) {
  const errors = validateReview(draft, { isRenewal, renewalSourceEnd });
  const first = Object.entries(errors).find(([field]) => !LATER.includes(field));
  if (first) throw new LeaseServiceError(first[1], first[0]);
  const terms = parseWizardTerms(draft);
  if (!terms) throw new LeaseServiceError('Please fix the highlighted fields.', 'startDate');
  return terms;
}

const wording = async (
  tx: Tx,
  organizationId: string,
  draft: WizardDraft,
  renewsLeaseId: string | null,
) => ({
  ...(await templateColumns(tx, organizationId, draft)),
  termsSnapshot: asJson({ ...storedTerms(draft), wizard: draft, renewsLeaseId }),
});

export async function createLeaseFromWizard(
  organizationId: string,
  draft: WizardDraft,
  status: 'DRAFT' | 'ACTIVE',
  client: PrismaClient = db,
): Promise<{ id: string }> {
  const terms = assertTerms(draft, false);
  return client.$transaction(async (tx) => {
    await lockUnit(tx, organizationId, draft.unitId);
    const tenants = await tx.tenant.findMany({
      where: { id: { in: draft.tenantIds }, organizationId },
      select: { id: true },
    });
    if (tenants.length !== new Set(draft.tenantIds).size)
      throw new LeaseServiceError('Tenant not found.', 'tenantIds');
    if (status === 'ACTIVE') await assertAvailable(tx, organizationId, draft.unitId, terms);
    const lease = await tx.lease.create({
      data: {
        organizationId,
        unitId: draft.unitId,
        ...terms,
        ...extrasColumn(draft.extras),
        ...(await wording(tx, organizationId, draft, null)),
        status,
      },
      select: { id: true },
    });
    await tx.leaseTenant.createMany({
      data: draft.tenantIds.map((tenantId) => ({
        organizationId,
        leaseId: lease.id,
        tenantId,
        isPrimary: tenantId === draft.primaryTenantId,
      })),
    });
    if (status === 'ACTIVE') {
      await tx.unit.updateMany({
        where: { id: draft.unitId, organizationId },
        data: { status: 'OCCUPIED' },
      });
      await takeOver(tx, organizationId, { ...terms, id: lease.id, unitId: draft.unitId });
      await keepSettings(tx, organizationId, lease.id);
      await ensureLeaseSetupCharges(tx, organizationId, lease.id);
    }
    await recordLeaseEvents(tx, organizationId, lease.id, [
      { kind: 'CREATED', message: status === 'DRAFT' ? 'Saved as draft' : 'Lease started' },
    ]);
    return lease;
  });
}

export async function createRenewalFromWizard(
  organizationId: string,
  sourceLeaseId: string,
  draft: WizardDraft,
  status: 'DRAFT' | 'ACTIVE',
  client: PrismaClient = db,
): Promise<{ id: string }> {
  return client.$transaction(async (tx) => {
    const source = await tx.lease.findFirst({
      where: { id: sourceLeaseId, organizationId, status: 'ACTIVE' },
      include: { tenants: true },
    });
    if (!source) throw new LeaseServiceError('Only an active lease can be renewed.');
    const terms = assertTerms({ ...draft, unitId: source.unitId }, true, source.endDate);
    await lockUnit(tx, organizationId, source.unitId);
    if (status === 'ACTIVE') await assertAvailable(tx, organizationId, source.unitId, terms);
    const lease = await tx.lease.create({
      data: {
        organizationId,
        unitId: source.unitId,
        ...terms,
        ...extrasColumn(draft.extras),
        ...(await wording(tx, organizationId, draft, source.id)),
        status,
      },
      select: { id: true },
    });
    const tenantIds = draft.tenantIds.length
      ? draft.tenantIds
      : source.tenants.map((t) => t.tenantId);
    await tx.leaseTenant.createMany({
      data: tenantIds.map((tenantId) => ({
        organizationId,
        leaseId: lease.id,
        tenantId,
        isPrimary:
          tenantId === draft.primaryTenantId ||
          (!draft.tenantIds.length &&
            source.tenants.find((t) => t.tenantId === tenantId)?.isPrimary === true),
      })),
    });
    if (status === 'ACTIVE') {
      await takeOver(tx, organizationId, { ...terms, id: lease.id, unitId: source.unitId });
      await keepSettings(tx, organizationId, lease.id);
      await ensureLeaseSetupCharges(tx, organizationId, lease.id);
    }
    await recordLeaseEvents(tx, organizationId, lease.id, [
      { kind: 'CREATED', message: 'Created as a renewal' },
      { kind: 'RENEWED' },
    ]);
    await recordLeaseEvents(tx, organizationId, source.id, [
      { kind: 'RENEWED' },
    ]);
    return lease;
  });
}
