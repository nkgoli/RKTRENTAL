import type { PrismaClient } from '@prisma/client';
import { closeTenantAccount } from '@/lib/auth/accounts';
import { stopEveryAutopayOf } from '@/lib/autopay/settings';
import { db } from '@/lib/db/client';
import { lockTenantContacts } from './identity';

/**
 * Turns off a tenant's login, or takes back the invite to one. Their autopay ends with it: nobody pays
 * by what they can't turn off themselves. Says which those were, or null where there was no login.
 */
export async function turnOffLogin(
  editor: { organizationId: string; name: string },
  tenantId: string,
  { client = db, now = new Date() }: { client?: PrismaClient; now?: Date } = {},
): Promise<{ autopays: string[] } | null> {
  const { organizationId } = editor;
  return client.$transaction(async (tx) => {
    await lockTenantContacts(tx, organizationId);
    const where = { id: tenantId, organizationId, user: { role: 'TENANT' } } as const;
    if (!(await tx.tenant.count({ where }))) return null;
    const autopays = await stopEveryAutopayOf(tx, editor, tenantId, now);
    await closeTenantAccount(tx, organizationId, tenantId);
    return { autopays };
  });
}
