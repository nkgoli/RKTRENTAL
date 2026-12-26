import type Stripe from 'stripe';
import { API_VERSION, type StripeServer } from './server';

/** What the app wants to hear of: `takeReport` in `src/lib/payments/reports.ts` knows what each is for. */
export const REPORTS = [
  'payment_intent.succeeded',
  'payment_intent.payment_failed',
  'payment_intent.canceled',
  'charge.refunded',
  'refund.created',
  'refund.updated',
  'refund.failed',
  'charge.dispute.created',
  'charge.dispute.updated',
  'charge.dispute.closed',
  'charge.dispute.funds_withdrawn',
  'charge.dispute.funds_reinstated',
  'setup_intent.succeeded',
  'setup_intent.setup_failed',
  'setup_intent.canceled',
  'payment_method.detached',
  'payment_method.automatically_updated',
  'mandate.updated',
  'account.updated',
  'capability.updated',
  'account.application.deauthorized',
] as const satisfies readonly Stripe.WebhookEndpointCreateParams.EnabledEvent[];

/** What `npm run stripe:webhook` made, among other addresses that the same Stripe account reports to. */
const OURS = { made_by: 'rocketrental' };

/**
 * Has Stripe report to `url` what happens in the landlords' accounts, and gives the secret that it signs
 * the reports with. Stripe tells that only once: it is null for an address that it reports to already.
 */
export async function reportTo({ stripe }: StripeServer, url: string): Promise<string | null> {
  for await (const known of stripe.webhookEndpoints.list({ limit: 100 })) {
    if (known.url !== url) continue;
    if (known.metadata.made_by !== OURS.made_by)
      throw new Error(
        `Stripe has an endpoint for ${url} already that isn’t from here: ${known.id}`,
      );
    await stripe.webhookEndpoints.update(known.id, {
      enabled_events: [...REPORTS],
      disabled: false,
    });
    return null;
  }
  const { secret } = await stripe.webhookEndpoints.create({
    url,
    connect: true,
    enabled_events: [...REPORTS],
    api_version: API_VERSION,
    metadata: OURS,
  });
  if (!secret) throw new Error('Stripe gave no secret for its reports');
  return secret;
}
