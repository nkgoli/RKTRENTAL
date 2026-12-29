import type { ReactNode } from 'react';
import { ReaderZone } from '@/components/shell/ReaderZone';
import { TenantShell } from '@/components/shell/TenantShell';
import { personOf } from '@/lib/auth/person';
import { getSession } from '@/lib/auth/server-session';
import { homeName } from '@/lib/homes/plan';
import { unreadCount } from '@/lib/messages/load';
import { emailNotices } from '@/lib/notifications/preference';
import { initials } from '@/lib/properties/format';
import { findTenantLeaseForPortal, managerContact } from '@/lib/tenant-portal';

export default async function TenantLayout({ children }: { children: ReactNode }) {
  const session = await getSession();
  const tenant = session?.role === 'TENANT' && session.tenantId ? session : null;
  const reader = tenant && personOf(tenant);
  const [lease, manager, notices, unread] = tenant
    ? await Promise.all([
        findTenantLeaseForPortal(tenant, { orLast: true }),
        managerContact(tenant.organizationId),
        emailNotices(tenant),
        reader ? unreadCount(reader).catch(() => 0) : 0,
      ])
    : [];
  return (
    <TenantShell
      initials={session ? initials(session.name) : ''}
      name={session?.name}
      home={lease ? homeName(lease.unit) : undefined}
      manager={manager}
      unread={unread}
      emailNotices={notices}
      several={session?.several}
    >
      <ReaderZone />
      {children}
    </TenantShell>
  );
}
