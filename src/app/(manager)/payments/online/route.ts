import { requireManagerRole } from '@/lib/auth/access';
import { originOf, publicOrigin } from '@/lib/mail/origin';
import { onlineDetailsPage } from '@/lib/payments/accounts';
import { seeOther } from '@/lib/see-other';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const SETTINGS = '/payments/settings';

/**
 * Leads a landlord to Stripe's page for their details. Such a page opens once, and only for a few
 * minutes: whoever comes back to an old one gets a new one here.
 */
export async function GET(request: Request) {
  const { organizationId } = await requireManagerRole();
  try {
    const origin = publicOrigin(originOf(request.headers), { signedIn: true });
    const page = await onlineDetailsPage(organizationId, {
      again: `${origin}/payments/online`,
      done: `${origin}${SETTINGS}`,
    });
    return seeOther(page ?? SETTINGS);
  } catch (error) {
    console.error('Stripe’s page for a landlord’s details could not be opened', error);
    return seeOther(`${SETTINGS}?notice=stripe-away`);
  }
}
