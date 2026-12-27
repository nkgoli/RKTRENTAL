import type { Prisma } from '@prisma/client';
import { assertPhotoWithinLimit } from './photo-limits';
import type { FileTarget, StoredDocument } from './types';

/** What holds the files of a kind of target. */
export const HOLDS = {
  lease: 'leaseId',
  property: 'propertyId',
  unit: 'unitId',
  expense: 'expenseId',
  condition: 'conditionEntryId',
  deduction: 'depositDeductionId',
  message: 'messageId',
  rule: 'houseRuleId',
} as const satisfies Record<FileTarget['kind'], keyof StoredDocument>;

export const heldBy = (organizationId: string, { kind, id }: FileTarget) => ({
  organizationId,
  [HOLDS[kind]]: id,
});

/** The photos that show a place. A repair's own stand with it; a tenant's are on the lease. */
export const galleryOf = (organizationId: string, target: FileTarget) => ({
  ...heldBy(organizationId, target),
  kind: 'PHOTO' as const,
  ...(target.kind === 'lease' ? {} : { maintenancePhoto: { is: null as null } }),
});

/** Until the transaction ends, nobody else adds, arranges or moves photos of this place. */
export const lockPhotos = (
  tx: Prisma.TransactionClient,
  organizationId: string,
  { kind, id }: FileTarget,
) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`photo-target:${organizationId}:${kind}:${id}`}))`;

/** Where a photo that comes to a place stands, if there is room for it. Called with its photos locked. */
export async function lastPlace(
  tx: Prisma.TransactionClient,
  organizationId: string,
  target: FileTarget,
  max: number | null,
): Promise<number> {
  const where = galleryOf(organizationId, target);
  const used = await tx.document.count({ where });
  assertPhotoWithinLimit(target, used, max);
  const top = await tx.document.findFirst({
    where,
    orderBy: { sortOrder: { sort: 'desc', nulls: 'last' } },
    select: { sortOrder: true },
  });
  return top?.sortOrder != null ? top.sortOrder + 1 : used;
}
