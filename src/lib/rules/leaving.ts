import type { Prisma } from '@prisma/client';
import { loadStay } from '@/lib/leases/tenancy';

/**
 * The rules made for a lease that is about to be deleted go on with another one of the same stay.
 * Where there is none they go with it, and the storage keys of their files are the answer.
 */
export async function takeRulesFrom(
  tx: Prisma.TransactionClient,
  organizationId: string,
  leaseId: string,
): Promise<string[]> {
  const where = { organizationId, leaseId };
  const rules = await tx.houseRule.findMany({
    where,
    select: { files: { select: { storageKey: true } } },
  });
  if (!rules.length) return [];
  const other = (await loadStay(tx, organizationId, leaseId)).find(({ id }) => id !== leaseId);
  if (!other) return rules.flatMap(({ files }) => files.map(({ storageKey }) => storageKey));
  await tx.houseRule.updateMany({ where, data: { leaseId: other.id } });
  return [];
}
