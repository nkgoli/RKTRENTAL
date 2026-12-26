import { fromAnotherSite } from '@/lib/auth/same-site';
import { getSession } from '@/lib/auth/server-session';
import { TENANT } from '@/components/shell/nav';
import { removeMethod } from '@/lib/payments/methods';
import { tell } from '@/lib/payments/paths';
import { seeOther } from '@/lib/see-other';

export const runtime = 'nodejs';

/** Removes one that a tenant doesn't want to use any more. */
export async function POST(request: Request) {
  const session = await getSession();
  if (session?.role !== 'TENANT' || !session.tenantId) return seeOther('/sign-in');
  if (fromAnotherSite(request)) return new Response(null, { status: 403 });
  const { organizationId, tenantId } = session;
  const id = String((await request.formData()).get('method') ?? '');
  const outcome = await removeMethod({ organizationId, tenantId }, id);
  // One that was gone already is what they wanted, too.
  const notice = outcome === 'autopay' ? 'method-in-use' : 'method-removed';
  return seeOther(tell(TENANT.methods, { notice }));
}
