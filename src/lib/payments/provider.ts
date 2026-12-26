import type { PaymentAccount, Prisma, PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { MockPaymentsProvider } from '@/lib/providers/mock';
import { isSandboxEnabled } from '@/lib/providers/sandbox';
import { StripePaymentsProvider } from '@/lib/providers/stripe/payments';
import { stripeServer } from '@/lib/providers/stripe/server';
import type { PaymentMethodType, PaymentsProvider } from '@/lib/providers/types';
import { paymentSettings } from './settings';

/** Where something was saved: the provider, and the landlord's account there. */
export type Place = { provider: string; accountId: string | null };

type Options = {
  client?: PrismaClient | Prisma.TransactionClient;
  /** Asks this one instead. */
  provider?: PaymentsProvider;
};

const isFrom = (provider: PaymentsProvider, { provider: name, accountId }: Place) =>
  provider.name === name && provider.accountId === accountId;

const TEST_PAYMENTS: Place = { provider: 'mock', accountId: null };
const testPayments = (takes?: PaymentMethodType[]) =>
  isSandboxEnabled() ? new MockPaymentsProvider(takes) : null;

/** What an account can take now. */
export const takenBy = ({
  bank,
  cards,
}: Pick<PaymentAccount, 'bank' | 'cards'>): PaymentMethodType[] => [
  ...(bank === 'active' ? (['ach'] as const) : []),
  ...(cards === 'active' ? (['card'] as const) : []),
];

/** That, less what the landlord doesn't want. */
export const wantedBy = <T extends PaymentMethodType>(
  takes: readonly T[],
  { takesCards }: { takesCards: boolean },
): T[] => takes.filter((type) => type !== 'card' || takesCards);

/**
 * Who takes the payments of a landlord's tenants: Stripe, once the landlord's account there is ready.
 * Until then, a demo has test payments. Null while nobody does. Once an account was ready there are no
 * test payments any more, whatever becomes of it: the tenants would think that they paid.
 */
export async function providerOf(
  organizationId: string,
  { client = db, provider: given }: Options = {},
): Promise<PaymentsProvider | null> {
  if (given) return given;
  const server = stripeServer();
  const [settings, accounts] = await Promise.all([
    paymentSettings(organizationId, client),
    server
      ? client.paymentAccount.findMany({
          where: { organizationId, provider: 'stripe', live: server.live },
        })
      : [],
  ]);
  if (!server || !accounts.some(({ readyAt }) => readyAt))
    return testPayments(wantedBy(['ach', 'card'], settings));
  const account = accounts.find(({ stoppedAt }) => !stoppedAt);
  const takes = account ? wantedBy(takenBy(account), settings) : [];
  return account && takes.length
    ? new StripePaymentsProvider(server, account.accountId, takes)
    : null;
}

/**
 * Who has the money of a payment, going by what it was paid with: by now, others may take new ones.
 * Null when they can't be asked any more.
 */
export async function providerBehind(
  organizationId: string,
  method: Place | null,
  { client = db, provider: given }: Options = {},
): Promise<PaymentsProvider | null> {
  // Payments from before methods were saved were all tests.
  const place = method ?? TEST_PAYMENTS;
  if (given) return !method || isFrom(given, place) ? given : null;
  if (place.provider === TEST_PAYMENTS.provider) return testPayments();
  const server = stripeServer();
  const account =
    server &&
    place.accountId &&
    (await client.paymentAccount.findFirst({
      where: { organizationId, accountId: place.accountId, live: server.live, goneAt: null },
    }));
  return server && account
    ? new StripePaymentsProvider(server, account.accountId, takenBy(account))
    : null;
}

/** Whether tenants can pay online, as it is said beside a ledger. */
export const onlineLabel = (provider: PaymentsProvider | null) =>
  !provider
    ? ({ text: 'No online payments', tone: 'neutral' } as const)
    : provider.test
      ? ({ text: 'Test payments', tone: 'warning' } as const)
      : ({ text: 'Online payments on', tone: 'success' } as const);

export const typeOf = (type: string): PaymentMethodType => (type === 'card' ? 'card' : 'ach');

/** Whether rent can be paid with it now. */
export const works = (
  method: Place & {
    type: string;
    confirmUrl: string | null;
    problem: string | null;
    removedAt: Date | null;
  },
  provider: PaymentsProvider | null,
): boolean =>
  Boolean(
    provider &&
    isFrom(provider, method) &&
    provider.takes.includes(typeOf(method.type)) &&
    !method.confirmUrl &&
    !method.problem &&
    !method.removedAt,
  );
