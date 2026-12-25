import type { ReactNode } from 'react';
import { TenantShell } from '@/components/shell/TenantShell';
import { getSession } from '@/lib/auth/server-session';
import { homeName } from '@/lib/homes/plan';
import { emailNotices } from '@/lib/notifications/preference';
import { initials } from '@/lib/properties/format';
import { findTenantLeaseForPortal, managerContact } from '@/lib/tenant-portal';

export default async function TenantLayout({ children }: { children: ReactNode }) {
  const session = await getSession();
  const tenant = session?.role === 'TENANT' && session.tenantId ? session : null;
  const [lease, manager, notices] = tenant
    ? await Promise.all([
        findTenantLeaseForPortal(tenant, { orLast: true }),
        managerContact(tenant.organizationId),
        emailNotices(tenant),
      ])
    : [];
  return (
    <TenantShell
      initials={session ? initials(session.name) : ''}
      name={session?.name}
      home={lease ? homeName(lease.unit) : undefined}
      manager={manager}
      emailNotices={notices}
      several={session?.several}
    >
      {children}
    </TenantShell>
  );
}
