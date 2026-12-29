import { Suspense, type ReactNode } from 'react';
import { ManagerShell } from '@/components/shell/ManagerShell';
import { ReaderZone } from '@/components/shell/ReaderZone';
import { Count } from '@/components/shell/waiting';
import { onTeam } from '@/lib/auth/areas';
import { ownDetails } from '@/lib/auth/own-details';
import { personOf } from '@/lib/auth/person';
import { getSession } from '@/lib/auth/server-session';
import type { AuthSession } from '@/lib/auth/session';
import { unreadCount } from '@/lib/messages/load';
import { emailNotices } from '@/lib/notifications/preference';
import { initials } from '@/lib/properties/format';
import { waitingFor } from '@/lib/today/load';

/** How much waits on Today. A page never waits for it, nor fails with it. */
async function Waiting({ session }: { session: AuthSession }) {
  const count = await waitingFor(session).catch(() => 0);
  return <Count count={count} />;
}

/** How many conversations wait for whoever writes to the tenants. */
async function Unread({ session }: { session: AuthSession }) {
  const reader = personOf(session, ['LEASING']);
  const count = reader ? await unreadCount(reader).catch(() => 0) : 0;
  return <Count count={count} what="unread" />;
}

export default async function ManagerLayout({ children }: { children: ReactNode }) {
  const session = await getSession();
  const mine = onTeam(session) ? session : null;
  const [details, notices] = mine ? await Promise.all([ownDetails(mine), emailNotices(mine)]) : [];
  const user = session
    ? {
        role: session.role,
        areas: session.areas,
        name: session.name,
        email: session.email,
        initials: initials(session.name),
        details: details ?? undefined,
        emailNotices: notices,
        several: session.several,
      }
    : undefined;
  const waiting = mine && (
    <Suspense fallback={null}>
      <Waiting session={mine} />
    </Suspense>
  );
  const unread = mine && (
    <Suspense fallback={null}>
      <Unread session={mine} />
    </Suspense>
  );
  return (
    <ManagerShell user={user} waiting={waiting} unread={unread}>
      <ReaderZone />
      {children}
    </ManagerShell>
  );
}
