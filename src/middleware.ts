import { NextRequest, NextResponse } from 'next/server';
import {
  canAccessRole,
  choosePath,
  isClosedTo,
  requiredRoleForRoute,
  roleHome,
} from '@/lib/auth/policy';
import { SESSION_COOKIE, verifySessionToken } from '@/lib/auth/session';

export async function middleware(request: NextRequest) {
  // Whoever has one of these links can use it, so it must not travel on or be kept.
  if (/^\/(?:apply|welcome|recover|sign-up)\//.test(request.nextUrl.pathname)) {
    const response = NextResponse.next();
    response.headers.set('Cache-Control', 'private, no-store');
    response.headers.set('Referrer-Policy', 'no-referrer');
    response.headers.set('X-Robots-Tag', 'noindex, nofollow');
    return response;
  }
  const method = request.method.toUpperCase();
  const hasSessionCookie = request.cookies.has(SESSION_COOKIE);
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && hasSessionCookie) {
    const origin = request.headers.get('origin');
    const requestHost = request.headers.get('host');
    const forwardedProtocol = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim();
    if (
      !origin ||
      !isAllowedRequestOrigin(origin, request.nextUrl.origin, requestHost, forwardedProtocol)
    )
      return NextResponse.json({ error: 'Invalid request origin' }, { status: 403 });
  }

  const requiredRole = requiredRoleForRoute(request.nextUrl.pathname);
  if (!requiredRole) return NextResponse.next();

  const token = request.cookies.get(SESSION_COOKIE)?.value;
  const session = await verifySessionToken(token);
  const { pathname, searchParams } = request.nextUrl;
  if (
    session &&
    canAccessRole(session.role, requiredRole) &&
    // Whoever has no other account hears from the page itself that it isn't theirs.
    !(session.several && isClosedTo(session, pathname))
  )
    return NextResponse.next();

  const query = new URLSearchParams(searchParams);
  // Next.js adds this one to its own requests.
  query.delete('_rsc');
  const page = query.size ? `${pathname}?${query}` : pathname;
  // Another of their accounts may be the one for it.
  if (session?.several) return NextResponse.redirect(new URL(choosePath(page), request.url));

  const redirectUrl = new URL(session ? roleHome(session.role) : '/sign-in', request.url);
  if (!session && token) {
    const response = NextResponse.redirect(redirectUrl);
    response.cookies.delete(SESSION_COOKIE);
    return response;
  }
  if (!session) redirectUrl.searchParams.set('next', page);
  else {
    redirectUrl.searchParams.set('notice', 'role');
    console.info('Role access denied', { pathname, role: session.role, requiredRole });
  }
  return NextResponse.redirect(redirectUrl);
}

export function isSameOrigin(origin: string, requestOrigin: string): boolean {
  try {
    return new URL(origin).origin === new URL(requestOrigin).origin;
  } catch {
    return false;
  }
}

export function isAllowedRequestOrigin(
  origin: string,
  requestOrigin: string,
  requestHost?: string | null,
  forwardedProtocol?: string | null,
): boolean {
  const acceptedOrigins = [requestOrigin];
  if (requestHost) {
    try {
      acceptedOrigins.push(`${new URL(requestOrigin).protocol}//${requestHost}`);
    } catch {
      return false;
    }
    if (forwardedProtocol && /^https?$/i.test(forwardedProtocol))
      acceptedOrigins.push(`${forwardedProtocol.toLowerCase()}://${requestHost}`);
  }
  return acceptedOrigins.some((candidate) => isSameOrigin(origin, candidate));
}

export const config = {
  matcher: [
    '/apply/:path*',
    '/welcome/:path+',
    '/recover/:path+',
    '/sign-up/:path+',
    '/dashboard/:path*',
    '/find/:path*',
    '/properties/:path*',
    '/money/:path*',
    '/taxes/:path*',
    '/leasing/:path*',
    '/tenants/:path*',
    '/inbox/:path*',
    '/owners/:path*',
    '/team/:path*',
    '/sandbox/:path*',
    '/leases/:path*',
    '/applications/:path*',
    '/payments/:path*',
    '/returns/:path*',
    '/rent-comps/:path*',
    '/maintenance/:path*',
    '/documents/:path*',
    '/integrations/:path*',
    '/notifications/:path*',
    '/rent-analysis/:path*',
    '/roi-analysis/:path*',
    '/more/:path*',
    '/home/:path*',
    '/pay/:path*',
    '/lease/:path*',
    '/condition/:path*',
    '/deposit/:path*',
    '/repairs/:path*',
    '/messages/:path*',
    '/api/:path*',
  ],
};
