import type { PrismaClient } from '@prisma/client';
import { vi } from 'vitest';
import { setUpOnline } from '@/lib/payments/accounts';
import { keepAddedMethod, addMethodPage } from '@/lib/payments/methods';
import { takeReport } from '@/lib/payments/reports';
import { stripeServer } from '@/lib/providers/stripe/server';
import type { Choice, StripeStandIn } from '../support/stripe';
import { createLandlord, d } from './landlord';

/** The server of the app has a key, and asks the stand-in with it. */
export const connected = ({ env }: StripeStandIn) => {
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
};

/** A landlord whose tenants pay into an account of the landlord's own at Stripe. */
export async function stripeLandlord(client: PrismaClient, stripe: StripeStandIn, now: Date) {
  const h = await createLandlord(client, now);
  const { organizationId } = h;
  await setUpOnline({ organizationId, email: 'morgan@example.com' }, { client, now });
  const { accountId } = await client.paymentAccount.findFirstOrThrow({ where: { organizationId } });
  /** Brings the app everything that Stripe has to report, in this order or another. */
  const hear = async (events = stripe.events.splice(0), at = now) => {
    const used = [];
    for (const event of events)
      used.push(await takeReport(event, stripeServer()!, { client, now: at }));
    return used;
  };
  await stripe.finishDetails(accountId);
  await hear();
  /** Somebody who owes December. */
  const renter = async (data: Parameters<typeof h.lease>[0] = {}) => {
    const dates = { startDate: d('2026-12-01'), endDate: d('2027-11-30') };
    const { id: leaseId, tenantId, unitId } = await h.lease({ ...dates, ...data });
    await h.post();
    const who = { organizationId, tenantId };
    /** Adds something to pay with on Stripe's page. */
    const add = async (choice: Choice) => {
      const type = ['bank', 'slow'].includes(choice) ? 'ach' : 'card';
      const page = await addMethodPage(
        who,
        { type, back: '/pay', origin: () => 'https://rent.example.com' },
        { client },
      );
      const { id } = stripe.pageOf(page!);
      stripe.choose(accountId, id, choice);
      return (await keepAddedMethod(who, id, { client }))!;
    };
    return { leaseId, tenantId, unitId, who, add };
  };
  return { ...h, accountId, account: stripe.accounts.get(accountId)!, hear, renter };
}
