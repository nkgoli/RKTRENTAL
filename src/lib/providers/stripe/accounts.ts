import { createHash } from 'node:crypto';
import type Stripe from 'stripe';
import { isGone } from './answers';
import type { StripeServer } from './server';

/**
 * A landlord's own account at Stripe. They have Stripe's whole dashboard and are Stripe's customer: it
 * takes its fees from them, and answers for what they can't pay back. This app only acts for them.
 */

type Account = Stripe.V2.Core.Account;

/** What Stripe says about an account. */
export type AccountNews = {
  /** Whether it can take cards, and money from banks: only what is "active" can. */
  cards: string;
  bank: string;
  /** Stripe waits for something from the landlord. */
  needsDetails: boolean;
  /** What happens to the account if it isn't there by then. */
  detailsDue: Date | null;
};

const INCLUDE = ['configuration.merchant', 'requirements'] as const;

const newsOf = ({ configuration, requirements }: Account): AccountNews => {
  const can = configuration?.merchant?.capabilities;
  const until = requirements?.summary?.minimum_deadline?.time;
  // What Stripe only wants some day is asked for when it is time.
  const needsDetails = (requirements?.entries ?? []).some(
    (entry) =>
      entry.awaiting_action_from === 'user' && entry.minimum_deadline.status !== 'eventually_due',
  );
  return {
    cards: can?.card_payments?.status ?? 'pending',
    bank: can?.ach_debit_payments?.status ?? 'pending',
    needsDetails,
    detailsDue: needsDetails && until ? new Date(until) : null,
  };
};

/** Opens one. Asked twice for the same one, there is only one. */
export async function openAccount(
  { stripe }: StripeServer,
  {
    organizationId,
    name,
    email,
    before,
  }: {
    organizationId: string;
    name: string;
    email: string;
    /** How many they have had. */
    before: number;
  },
): Promise<string> {
  const asked = {
    contact_email: email,
    display_name: name,
    dashboard: 'full',
    identity: { country: 'us' },
    configuration: {
      merchant: {
        // Real estate agents and managers, rentals.
        mcc: '6513',
        capabilities: {
          card_payments: { requested: true },
          ach_debit_payments: { requested: true },
        },
      },
    },
    defaults: {
      currency: 'usd',
      profile: { product_description: 'Rent for homes, paid by the tenants every month.' },
      responsibilities: { fees_collector: 'stripe', losses_collector: 'stripe' },
    },
    metadata: { organizationId },
  } satisfies Stripe.V2.Core.AccountCreateParams;
  // With other details it is another request: Stripe refuses a known key for that.
  const details = createHash('sha256').update(JSON.stringify(asked)).digest('hex').slice(0, 16);
  const { id } = await stripe.v2.core.accounts.create(asked, {
    idempotencyKey: `account:${organizationId}:${before}:${details}`,
  });
  return id;
}

/** How it stands. Null when it is closed, or when the landlord disconnected this app from it. */
export async function readAccount(
  { stripe }: StripeServer,
  accountId: string,
): Promise<AccountNews | null> {
  try {
    const account = await stripe.v2.core.accounts.retrieve(accountId, { include: [...INCLUDE] });
    return account.closed ? null : newsOf(account);
  } catch (error) {
    if (isGone(error)) return null;
    throw error;
  }
}

/** Stripe's page for what it needs to know about them. It opens once, and only for a few minutes. */
export async function detailsPage(
  { stripe }: StripeServer,
  accountId: string,
  { again, done }: { again: string; done: string },
): Promise<string> {
  const { url } = await stripe.v2.core.accountLinks.create({
    account: accountId,
    use_case: {
      type: 'account_onboarding',
      account_onboarding: {
        // All of it at once, so that payouts don't stop later for something that wasn't asked.
        collection_options: { fields: 'eventually_due' },
        refresh_url: again,
        return_url: done,
      },
    },
  });
  return url;
}
