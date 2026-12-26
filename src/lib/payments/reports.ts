import type { PrismaClient } from '@prisma/client';
import type Stripe from 'stripe';
import { db } from '@/lib/db/client';
import { askAboutPayment } from '@/lib/ledger/news';
import { idOf, looksOf } from '@/lib/providers/stripe/answers';
import { StripePaymentsProvider } from '@/lib/providers/stripe/payments';
import type { StripeServer } from '@/lib/providers/stripe/server';
import type { AddedMethod } from '@/lib/providers/types';
import { askAboutAccount, loseAccount } from './accounts';
import type { Failure } from './failures';
import { askAboutMethods } from './methods';
import { takenBy } from './provider';

/**
 * What Stripe reports about the landlords' accounts. Its reports can come late, twice and out of turn. So
 * each of them only says where to look: what counts is how that stands at Stripe by now.
 * Stripe is asked for the kinds of reports that are named here by `REPORTS`, in its `webhook.ts`.
 *
 * False when a report is about nothing in the app. Throws when Stripe should send it again.
 */
export async function takeReport(
  event: Stripe.Event,
  server: StripeServer,
  { client = db, now = new Date() }: { client?: PrismaClient; now?: Date } = {},
): Promise<boolean> {
  // An address for real money also gets reports about tests.
  if (!event.account || event.livemode !== server.live) return false;
  const account = await client.paymentAccount.findFirst({
    where: { accountId: event.account, provider: 'stripe', live: server.live, goneAt: null },
  });
  if (!account) return false;
  const { accountId, organizationId } = account;

  /** The landlord can use the same account for other things: then there is no such payment here. */
  const payment = async (intent: string | { id: string } | null, paymentId?: string) => {
    const providerReference = idOf(intent);
    if (!providerReference) return false;
    const provider = new StripePaymentsProvider(server, accountId, takenBy(account));
    const asked = { organizationId, providerReference, paymentId };
    return (await askAboutPayment(client, asked, provider, now)).known;
  };
  const method = async (
    token: string | { id: string },
    data: Partial<Pick<AddedMethod, 'last4' | 'brand' | 'funding'>> & { problem?: Failure | null },
  ) => {
    const where = { organizationId, provider: 'stripe', accountId, removedAt: null };
    const { count } = await client.paymentMethod.updateMany({
      where: { ...where, providerToken: idOf(token)! },
      data,
    });
    return count > 0;
  };

  switch (event.type) {
    case 'payment_intent.succeeded':
    case 'payment_intent.payment_failed':
    case 'payment_intent.canceled': {
      const intent = event.data.object;
      return payment(intent, intent.metadata.paymentId);
    }
    case 'charge.refunded':
    case 'refund.created':
    case 'refund.updated':
    case 'refund.failed':
    case 'charge.dispute.created':
    case 'charge.dispute.updated':
    case 'charge.dispute.closed':
    case 'charge.dispute.funds_withdrawn':
    case 'charge.dispute.funds_reinstated':
      return payment(event.data.object.payment_intent);

    case 'setup_intent.succeeded':
    case 'setup_intent.setup_failed':
    case 'setup_intent.canceled': {
      const which = { organizationId, setupId: event.data.object.id };
      const answered = await askAboutMethods(which, { client });
      if (!answered) throw new Error('A bank account could not be checked');
      return true;
    }
    case 'payment_method.detached':
      return method(event.data.object, { problem: 'unusable' });
    case 'mandate.updated': {
      // The tenant took back that rent may be taken from their account, or their bank did.
      const { status, payment_method: token } = event.data.object;
      return status === 'inactive' && method(token, { problem: 'stopped' });
    }
    case 'payment_method.automatically_updated': {
      // Their bank sent them a new card.
      const { id } = event.data.object;
      const on = { stripeAccount: accountId };
      const looks = looksOf(await server.stripe.paymentMethods.retrieve(id, {}, on));
      if (!looks) return false;
      const { last4, brand, funding } = looks;
      return method(id, { last4, brand, funding, problem: null });
    }

    case 'account.updated':
    case 'capability.updated':
      await askAboutAccount(accountId, { client, now });
      return true;
    case 'account.application.deauthorized':
      await loseAccount(accountId, { client, now });
      return true;
    default:
      return false;
  }
}
