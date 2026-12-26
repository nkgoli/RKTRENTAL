import { getSession } from '@/lib/auth/server-session';
import { keepAddedMethod } from '@/lib/payments/methods';
import { backTo, tell } from '@/lib/payments/paths';
import { seeOther } from '@/lib/see-other';

export const runtime = 'nodejs';

/**
 * Where the provider sends a tenant once they have added something. They come from another site, so that
 * is no reason to turn them away: what is saved is what the provider says is theirs.
 */
export async function GET(request: Request) {
  const session = await getSession();
  if (session?.role !== 'TENANT' || !session.tenantId) return seeOther('/sign-in');
  const { organizationId, tenantId } = session;
  const { searchParams } = new URL(request.url);
  const back = backTo(searchParams.get('back'));
  try {
    const added = await keepAddedMethod(
      { organizationId, tenantId },
      searchParams.get('method') ?? '',
    );
    return seeOther(
      tell(
        back,
        added
          ? { method: added.id, notice: added.confirmUrl ? 'method-confirm' : 'method-added' }
          : { notice: 'method-failed' },
      ),
    );
  } catch (error) {
    console.error('A payment method could not be saved', error);
    return seeOther(tell(back, { notice: 'method-failed' }));
  }
}
