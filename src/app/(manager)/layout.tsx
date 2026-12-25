import { Suspense, type ReactNode } from 'react';
import { ManagerShell } from '@/components/shell/ManagerShell';
import { Count } from '@/components/shell/waiting';
import { getSession } from '@/lib/auth/server-session';
import type { AuthSession } from '@/lib/auth/session';
import { initials } from '@/lib/properties/format';
import { ownPhone } from '@/lib/tenant-portal/contact';
import { waitingFor } from '@/lib/today/load';

const ROLE_LABEL: Record<string, string> = {
  MANAGER: 'Property manager',
  OWNER: 'Owner',
  ADMIN: 'Administrator',
};

/** How much waits on Today. A page never waits for it, nor fails with it. */
async function Waiting({ session }: { session: AuthSession }) {
  const count = await waitingFor(session).catch(() => 0);
  return <Count count={count} />;
}

export default async function ManagerLayout({ children }: { children: ReactNode }) {
  const session = await getSession();
  const user = session
    ? {
        name: session.name,
        role: ROLE_LABEL[session.role] ?? 'Property manager',
        initials: initials(session.name),
        phone: session.role === 'MANAGER' ? await ownPhone(session) : undefined,
        several: session.several,
      }
    : undefined;
  const waiting = session?.role === 'MANAGER' && (
    <Suspense fallback={null}>
      <Waiting session={session} />
    </Suspense>
  );
  return (
    <ManagerShell user={user} waiting={waiting}>
      {children}
    </ManagerShell>
  );
}
