import { cookies } from 'next/headers';
import { db } from '@/lib/db/client';
import { ZONE_COOKIE, zoneFrom } from '@/lib/reader-day';
import { areasOf } from './areas';
import {
  createSessionToken,
  isAuthRole,
  SESSION_COOKIE,
  SESSION_TTL_SECONDS,
  sessionCookieSecure,
  verifySessionToken,
  type AuthSession,
  type SessionIdentity,
} from './session';

type SessionUser = {
  id: string;
  organizationId: string;
  email: string;
  name: string;
  role: string;
  areas?: readonly string[];
  updatedAt: Date;
  tenant: { id: string } | null;
};

/** Reconcile the signed token with current user state; User.updatedAt acts as the revocation version. */
export function hydrateCurrentSession(token: AuthSession, user: SessionUser | null): AuthSession | null {
  if (
    !user ||
    user.id !== token.subjectId ||
    user.organizationId !== token.organizationId ||
    user.updatedAt.getTime() !== token.authVersion ||
    !isAuthRole(user.role) ||
    (user.role === 'TENANT' && !user.tenant?.id) ||
    (user.role === 'HELPER' && !areasOf(user).length)
  )
    return null;
  const tenantId = user.role === 'TENANT' ? user.tenant!.id : undefined;
  return {
    ...token,
    email: user.email,
    name: user.name,
    role: user.role,
    areas: user.role === 'HELPER' ? areasOf(user) : undefined,
    ...(tenantId ? { tenantId } : { tenantId: undefined }),
  };
}

/**
 * Signs this browser in. The identity comes from a checked password or a checked link. Whoever goes
 * on to another of their accounts stays signed in no longer than they were: `until`, in seconds.
 */
export async function startSession(
  identity: SessionIdentity,
  { until }: { until?: number } = {},
): Promise<void> {
  const left = until === undefined ? SESSION_TTL_SECONDS : until - Math.floor(Date.now() / 1000);
  (await cookies()).set(SESSION_COOKIE, await createSessionToken(identity, { until }), {
    httpOnly: true,
    secure: sessionCookieSecure(),
    sameSite: 'lax',
    path: '/',
    maxAge: Math.max(0, Math.min(left, SESSION_TTL_SECONDS)),
  });
}

export async function getSession(): Promise<AuthSession | null> {
  const cookieStore = await cookies();
  const token = await verifySessionToken(cookieStore.get(SESSION_COOKIE)?.value);
  if (!token) return null;
  try {
    const user = await db.user.findFirst({
      where: { id: token.subjectId, organizationId: token.organizationId },
      select: {
        id: true,
        organizationId: true,
        email: true,
        name: true,
        role: true,
        areas: true,
        updatedAt: true,
        tenant: { select: { id: true } },
      },
    });
    const session = hydrateCurrentSession(token, user);
    return session && { ...session, zone: zoneFrom(cookieStore.get(ZONE_COOKIE)?.value) };
  } catch {
    // Do not authenticate from a stale token when the revocation check is unavailable.
    return null;
  }
}
