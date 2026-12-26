import { fromAnotherSite } from '@/lib/auth/same-site';
import { getSession } from '@/lib/auth/server-session';
import { seeOther } from '@/lib/see-other';
import { submitRent } from '../submission';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  const session = await getSession();
  if (!session || session.role !== 'TENANT') return seeOther('/sign-in');
  // Retain the server action's browser-origin boundary on this native POST endpoint.
  if (fromAnotherSite(request)) return new Response(null, { status: 403 });
  let notice: string;
  try {
    notice = await submitRent(await request.formData(), session);
  } catch {
    // An unexpected transport/service error may follow a completed charge. Never retry here
    // or tell the tenant that nothing was charged; the ledger remains the source of truth.
    notice = 'payment-unconfirmed';
  }
  return seeOther(`/pay?notice=${notice}#payment-result`);
}
