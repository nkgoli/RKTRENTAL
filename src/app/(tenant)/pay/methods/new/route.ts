import { fromAnotherSite } from '@/lib/auth/same-site';
import { getSession } from '@/lib/auth/server-session';
import { originOf, publicOrigin } from '@/lib/mail/origin';
import { addMethodPage } from '@/lib/payments/methods';
import { backTo, tell } from '@/lib/payments/paths';
import { seeOther } from '@/lib/see-other';

export const runtime = 'nodejs';

/** Leads a tenant to the provider's page, where they enter a bank account or a card. */
export async function GET(request: Request) {
  const session = await getSession();
  if (session?.role !== 'TENANT' || !session.tenantId) return seeOther('/sign-in');
  if (fromAnotherSite(request)) return new Response(null, { status: 403 });
  const { organizationId, tenantId } = session;
  const { searchParams } = new URL(request.url);
  const back = backTo(searchParams.get('back'));
  try {
    const page = await addMethodPage(
      { organizationId, tenantId },
      {
        type: searchParams.get('type') === 'card' ? 'card' : 'ach',
        back,
        origin: () => publicOrigin(originOf(request.headers), { signedIn: true }),
      },
    );
    return seeOther(page ?? tell(back, { notice: 'unavailable' }));
  } catch (error) {
    console.error('The page to add a payment method could not be opened', error);
    return seeOther(tell(back, { notice: 'method-failed' }));
  }
}
