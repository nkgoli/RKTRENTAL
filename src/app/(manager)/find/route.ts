import { NextRequest, NextResponse } from 'next/server';
import { canAccessRole } from '@/lib/auth/policy';
import { getSession } from '@/lib/auth/server-session';
import { search } from '@/lib/find/search';

const headers = { 'Cache-Control': 'private, no-store' };

/** What somebody types is a person's name more often than not, so it is never part of an address. */
export async function POST(request: NextRequest) {
  const session = await getSession();
  if (!session || !canAccessRole(session.role, 'MANAGER'))
    return NextResponse.json({ error: 'Sign in again' }, { status: 401, headers });
  const body: unknown = await request.json().catch(() => null);
  const typed = body && typeof body === 'object' && 'q' in body ? body.q : null;
  if (typeof typed !== 'string' || typed.length > 80)
    return NextResponse.json({ error: 'Search for up to 80 characters' }, { status: 400, headers });
  return NextResponse.json(await search(session.organizationId, typed.trim()), { headers });
}
