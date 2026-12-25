import { NextRequest, NextResponse } from 'next/server';
import { requireManagerRole } from '@/lib/auth/access';
import { db } from '@/lib/db/client';

const NOTICES = ['draft-deleted', 'draft-gone', 'lease-removed'];

/**
 * Finishes the deletion of a lease through a full document load (its page no longer exists, and a
 * fresh load refreshes every list count). The destination is rebuilt from an authorized unit,
 * never taken from the caller.
 */
export async function GET(request: NextRequest) {
  const session = await requireManagerRole();
  const headers = { 'Cache-Control': 'no-store', Vary: 'RSC' };
  if (request.headers.get('rsc') === '1') return new NextResponse(null, { status: 204, headers });
  const params = request.nextUrl.searchParams;
  const notice = NOTICES.find((one) => one === params.get('notice')) ?? NOTICES[0];
  const to = params.get('to');
  const unitId = params.get('unit');
  const unit =
    to && unitId
      ? await db.unit.findFirst({
          where: { id: unitId, organizationId: session.organizationId },
          select: { id: true, propertyId: true },
        })
      : null;
  const location = !unit
    ? `/leases?${notice === 'lease-removed' ? '' : 'tab=drafts&'}notice=${notice}`
    : to === 'leasing' || to === 'home'
      ? `/${to === 'home' ? 'properties' : to}?${new URLSearchParams({ home: unit.id, notice })}`
      : `/properties/${encodeURIComponent(unit.propertyId)}/leases?${new URLSearchParams({
          ...(to === 'unit' ? { unit: unit.id } : {}),
          notice,
        })}`;
  return new NextResponse(null, { status: 303, headers: { ...headers, Location: location } });
}
