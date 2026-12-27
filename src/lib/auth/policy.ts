import type { Prisma } from '@prisma/client';
import { may, mayOpen, TEAM_ROUTES, type Member } from './areas';
import type { AuthRole, AuthSession } from './session';

const tenantRoutes = ['/home', '/pay', '/lease', '/condition', '/deposit', '/repairs', '/messages'];

function matchesRoute(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

export function requiredRoleForRoute(pathname: string): 'MANAGER' | 'TENANT' | null {
  if (TEAM_ROUTES.some((prefix) => matchesRoute(pathname, prefix))) return 'MANAGER';
  if (tenantRoutes.some((prefix) => matchesRoute(pathname, prefix))) return 'TENANT';
  return null;
}

/** A helper is let through to the manager's pages. Each of them says itself whether it is theirs. */
export function canAccessRole(
  role: AuthRole | undefined,
  requiredRole: 'MANAGER' | 'TENANT',
): boolean {
  if (requiredRole === 'MANAGER') return role === 'MANAGER' || role === 'HELPER';
  return role === 'TENANT';
}

/** A page of the team that turns a helper away. */
export const isClosedTo = (who: Member, page: string): boolean =>
  who.role === 'HELPER' &&
  requiredRoleForRoute(page.split(/[?#]/)[0]) === 'MANAGER' &&
  !mayOpen(who, page);

/** Only managers may perform writes through manager-only actions. */
export function canWriteAsRole(role: AuthRole | undefined): boolean {
  return role === 'MANAGER';
}

export function roleHome(role: AuthRole): string {
  if (role === 'TENANT') return '/home';
  if (role === 'MANAGER' || role === 'HELPER') return '/dashboard';
  if (role === 'OWNER') return '/sign';
  return '/sign-out';
}

/** Where somebody with several accounts says which one to open, and a page with it. */
export const choosePath = (page?: string | null): string =>
  page ? `/accounts?${new URLSearchParams({ next: page })}` : '/accounts';

export function safeRedirectTarget(candidate: string | null | undefined, role: AuthRole): string {
  if (
    !candidate ||
    !candidate.startsWith('/') ||
    candidate.startsWith('//') ||
    candidate.includes('\\')
  ) {
    return roleHome(role);
  }
  // A designated owner can authenticate directly into the narrow signing API.
  // General owner navigation and manager permissions remain unchanged.
  if (
    role !== 'ADMIN' &&
    (/^\/api\/leases\/[A-Za-z0-9_-]+\/signing$/.test(candidate) ||
      /^\/sign(?:\/leases\/[A-Za-z0-9_-]+)?$/.test(candidate))
  )
    return candidate;
  const [pathname] = candidate.split(/[?#]/);
  const requiredRole = requiredRoleForRoute(pathname);
  return requiredRole && canAccessRole(role, requiredRole) ? candidate : roleHome(role);
}

export function buildLeaseAccessWhere(
  session: Pick<AuthSession, 'role' | 'organizationId' | 'tenantId'> &
    Partial<Pick<AuthSession, 'subjectId' | 'areas'>>,
  leaseId: string,
): Prisma.LeaseWhereInput | null {
  if (session.role === 'TENANT') {
    if (!session.tenantId) return null;
    return {
      id: leaseId,
      organizationId: session.organizationId,
      tenants: {
        some: {
          tenantId: session.tenantId,
          organizationId: session.organizationId,
        },
      },
    };
  }
  if (may(session, 'LEASING')) {
    return { id: leaseId, organizationId: session.organizationId };
  }
  if (session.role === 'OWNER' && session.subjectId) {
    return {
      id: leaseId,
      organizationId: session.organizationId,
      unit: { property: { ownerId: session.subjectId, organizationId: session.organizationId } },
    };
  }
  return null;
}

/** What everybody has signed, one tenant among them. It stays open to them for good. */
export const signedBy = (tenantId: string) =>
  ({
    signedAt: { not: null },
    parties: { some: { tenantId, signedAt: { not: null } } },
  }) satisfies Prisma.LeaseAgreementWhereInput;

/** Who may read the agreement of a lease: whoever sees the lease, and a tenant who signed it and left. */
export function buildAgreementAccessWhere(
  session: Parameters<typeof buildLeaseAccessWhere>[0],
  leaseId: string,
): Prisma.LeaseWhereInput | null {
  const where = buildLeaseAccessWhere(session, leaseId);
  if (!where || session.role !== 'TENANT') return where;
  const { id, organizationId, ...theirs } = where;
  return {
    id,
    organizationId,
    OR: [theirs, { agreements: { some: signedBy(session.tenantId!) } }],
  };
}

/** A manager can read the whole organization; an owner only sees their own properties. */
export function buildPropertyAccessWhere(
  session: Pick<AuthSession, 'role' | 'organizationId' | 'subjectId'>,
): Prisma.PropertyWhereInput | null {
  if (session.role === 'MANAGER') return { organizationId: session.organizationId };
  if (session.role === 'OWNER')
    return { organizationId: session.organizationId, ownerId: session.subjectId };
  return null;
}
