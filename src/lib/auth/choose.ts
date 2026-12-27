import type { PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { homeName } from '@/lib/homes/plan';
import { findTenantLeaseForPortal } from '@/lib/tenant-portal/service';
import { mayOpen } from './areas';
import { buildAgreementAccessWhere, canAccessRole, requiredRoleForRoute } from './policy';
import type { AuthRole, SessionIdentity } from './session';

/** The lease that a page is there to sign, or to read as it was signed. */
const leaseToSign = (pathname: string) =>
  (/^\/sign\/leases\/([\w-]{1,100})$/.exec(pathname) ??
    /^\/api\/leases\/([\w-]{1,100})\/signing$/.exec(pathname))?.[1];

/** Those of somebody's accounts that a page is for. None when it is for nobody in particular. */
export async function accountsFor(
  accounts: readonly SessionIdentity[],
  page: string,
  client: PrismaClient = db,
): Promise<SessionIdentity[]> {
  const [pathname] = page.split(/[?#]/);
  const lease = leaseToSign(pathname);
  if (lease) {
    const theirs = await Promise.all(
      accounts.map((account) => {
        const where = buildAgreementAccessWhere(account, lease);
        return where && client.lease.findFirst({ where, select: { id: true } });
      }),
    );
    return accounts.filter((_, index) => theirs[index]);
  }
  const role = requiredRoleForRoute(pathname);
  if (role === 'MANAGER') return accounts.filter((account) => mayOpen(account, pathname));
  return role ? accounts.filter((account) => canAccessRole(account.role, role)) : [];
}

export type AccountRow = {
  id: string;
  role: AuthRole;
  /** A tenant's home, or whose account it is. */
  title: string;
};

/** What somebody tells their accounts apart by. */
export async function describeAccounts(
  accounts: readonly SessionIdentity[],
  client: PrismaClient = db,
): Promise<AccountRow[]> {
  const organizations = await client.organization.findMany({
    where: { id: { in: accounts.map(({ organizationId }) => organizationId) } },
    select: { id: true, name: true },
  });
  return Promise.all(
    accounts.map(async (account) => {
      const { subjectId, organizationId, role } = account;
      const lease =
        role === 'TENANT'
          ? await findTenantLeaseForPortal(account, { orLast: true, client })
          : null;
      const landlord = organizations.find(({ id }) => id === organizationId)?.name ?? '';
      return { id: subjectId, role, title: lease ? homeName(lease.unit) : landlord };
    }),
  );
}
