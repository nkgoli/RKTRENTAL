import Stripe from 'stripe';
import { takeReport } from '@/lib/payments/reports';
import { stripeServer } from '@/lib/providers/stripe/server';

export const runtime = 'nodejs';

/** Stripe's reports about the landlords' accounts. What gets no answer with a 200 comes again later. */
export async function POST(request: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
  const server = stripeServer();
  if (!secret || !server)
    return Response.json({ error: 'Webhook not configured' }, { status: 503 });
  const body = await request.text();
  let event: Stripe.Event;
  try {
    const signature = request.headers.get('stripe-signature') ?? '';
    event = Stripe.webhooks.constructEvent(body, signature, secret);
  } catch {
    return Response.json({ error: 'Invalid webhook' }, { status: 400 });
  }
  try {
    return Response.json({ received: true, used: await takeReport(event, server) });
  } catch (error) {
    console.error('A report from Stripe could not be used', error);
    return Response.json({ error: 'Webhook processing failed' }, { status: 500 });
  }
}
