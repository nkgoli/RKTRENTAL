import { stripeServer } from '../src/lib/providers/stripe/server';
import { reportTo } from '../src/lib/providers/stripe/webhook';

/**
 * Tells Stripe where this app is, so that it reports there what happens in the landlords' accounts:
 *
 *   npm run stripe:webhook -- https://rent.example.com
 *
 * Without an address it is ROCKETRENTAL_APP_URL. After an update that needs more reports, run it again.
 */
async function main() {
  const app = process.argv[2] || process.env.ROCKETRENTAL_APP_URL || '';
  if (!app.startsWith('https:') || !URL.canParse(app))
    throw new Error(
      'Name the https address of the app. For this computer, see docs/payments/stripe.md.',
    );
  const server = stripeServer();
  if (!server)
    throw new Error(
      'STRIPE_SECRET_KEY is missing, or it is for real money while ROCKETRENTAL_SANDBOX is on.',
    );
  const url = `${new URL(app).origin}/api/webhooks/stripe`;
  const secret = await reportTo(server, url);
  console.log(`Stripe reports ${server.live ? 'real' : 'test'} payments to ${url}`);
  console.log(
    secret
      ? `STRIPE_WEBHOOK_SECRET=${secret}`
      : 'It did so before: STRIPE_WEBHOOK_SECRET stays the same. Stripe’s dashboard shows it.',
  );
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
