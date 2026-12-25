import { Suspense, type ReactNode } from 'react';
import { ManagerShell } from '@/components/shell/ManagerShell';
import { Count } from '@/components/shell/waiting';
import { ownDetails } from '@/lib/auth/own-details';
import { getSession } from '@/lib/auth/server-session';
import type { AuthSession } from '@/lib/auth/session';
import { initials } from '@/lib/properties/format';
import { waitingFor } from '@/lib/today/load';

/** How much waits on Today. A page never waits for it, nor fails with it. */
async function Waiting({ session }: { session: AuthSession }) {
  const count = await waitingFor(session).catch(() => 0);
  return <Count count={count} />;
}

export default async function ManagerLayout({ children }: { children: ReactNode }) {
  const session = await getSession();
  const details = session?.role === 'MANAGER' ? await ownDetails(session) : null;
  const user = session
    ? {
        name: session.name,
        email: session.email,
        initials: initials(session.name),
        details: details ?? undefined,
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
