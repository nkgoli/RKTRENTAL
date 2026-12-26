import { notFound, redirect } from 'next/navigation';
import { db } from '@/lib/db/client';
import { may, onTeam, type Area } from './areas';
import { buildLeaseAccessWhere, canWriteAsRole, roleHome } from './policy';
import { getSession } from './server-session';
import type { AuthRole, AuthSession } from './session';

async function sessionThat(allows: (session: AuthSession) => boolean): Promise<AuthSession> {
  const session = await getSession();
  if (!session) redirect('/sign-in');
  if (!allows(session)) redirect(`${roleHome(session.role)}?notice=role`);
  return session;
}

export const requireRole = (...roles: AuthRole[]): Promise<AuthSession> =>
  sessionThat(({ role }) => roles.includes(role));

/** Whoever runs the company, and none of their helpers. */
export const requireManagerRole = (): Promise<AuthSession> => requireRole('MANAGER');

export const requireManagerWriteRole = (): Promise<AuthSession> =>
  sessionThat(({ role }) => canWriteAsRole(role));

/** Whoever runs the company, and the helpers who have one of these areas. */
export const requireArea = (...areas: Area[]): Promise<AuthSession> =>
  sessionThat((session) => may(session, ...areas));

/** Everybody who works for the company. What isn't theirs has to be left out for them. */
export const requireTeam = (): Promise<AuthSession> => sessionThat(onTeam);

export const requireTenantRole = (): Promise<AuthSession> => requireRole('TENANT');

export async function findLeaseAccess(session: AuthSession, leaseId: string) {
  // Owner-scoped policy helpers are retained for a future owner view, but no current
  // manager API or page may expose lease data to owners.
  if (session.role === 'OWNER') return null;

  const where = buildLeaseAccessWhere(session, leaseId);
  if (!where) return null;

  return db.lease.findFirst({
    where,
    select: { id: true, organizationId: true },
  });
}

export async function requireLeaseAccess(leaseId: string) {
  const session = await requireRole('MANAGER', 'HELPER', 'TENANT');
  const lease = await findLeaseAccess(session, leaseId);
  if (!lease) notFound();
  return { ...lease, tenantId: session.tenantId };
}
