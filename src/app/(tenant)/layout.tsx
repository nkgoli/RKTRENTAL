import type { ReactNode } from 'react';
import { TenantShell } from '@/components/shell/TenantShell';
import { getSession } from '@/lib/auth/server-session';
import { emailNotices } from '@/lib/notifications/preference';
import { initials, unitLabel } from '@/lib/properties/format';
import { findTenantLeaseForPortal } from '@/lib/tenant-portal';

export default async function TenantLayout({ children }: { children: ReactNode }) {
  const session = await getSession();
  const tenant = session?.role === 'TENANT' && session.tenantId ? session : null;
  const [lease, notices] = tenant
    ? await Promise.all([findTenantLeaseForPortal(tenant), emailNotices(tenant)])
    : [null];
  return (
    <TenantShell
      initials={session ? initials(session.name) : undefined}
      name={session?.name}
      premises={lease ? unitLabel(lease.unit.property, lease.unit) : undefined}
      emailNotices={notices}
    >
      {children}
    </TenantShell>
  );
}
