import type { PaymentAccount, Prisma, PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { lock, ONE_AT_A_TIME } from '@/lib/ledger/store';
import { isSandboxEnabled } from '@/lib/providers/sandbox';
import { detailsPage, openAccount, readAccount } from '@/lib/providers/stripe/accounts';
import { stripeServer, type StripeServer } from '@/lib/providers/stripe/server';
import type { PaymentMethodType } from '@/lib/providers/types';
import type { OnlineStep } from '@/lib/today/tasks';
import { askEach } from './ask-each';
import { takenBy, wantedBy } from './provider';
import { paymentSettings } from './settings';

/**
 * Rent that is paid online goes to an account of the landlord's own at Stripe. They open it from here,
 * tell Stripe who they are on Stripe's own page, and can switch it off again. A server with a test key
 * has test accounts, and never mixes them with real ones.
 */

export type OnlinePayments = {
  state:
    /** This server has no key for Stripe, and there are no test payments either. */
    | 'none'
    /** It has none, but it is a demo: tenants can make test payments. */
    | 'demo'
    /** They have no account yet. */
    | 'new'
    /** Stripe waits for them. */
    | 'details'
    /** They wait for Stripe. */
    | 'review'
    /** Stripe doesn't take them. */
    | 'refused'
    /** Tenants can pay. */
    | 'on'
    /** They switched it off. */
    | 'off';
  /** No money moves. */
  test: boolean;
  /** What tenants can pay with, while it is on. None where the account could only take cards, and they are off. */
  takes: PaymentMethodType[];
  /** Stripe waits for something from them. It can do so while tenants already pay. */
  needsDetails: boolean;
  /** Until when, where Stripe says so. */
  detailsDue: Date | null;
};

type Client = PrismaClient | Prisma.TransactionClient;
type Options = { client?: PrismaClient; now?: Date };

const PROVIDER = 'stripe';
const DAY_MS = 86_400_000;
/** Somebody who comes back from Stripe's page a second time sees the news. */
const FRESH_MS = 10_000;

/** The one in use, or else the one that they used last. */
const accountOf = (client: Client, organizationId: string, { live }: StripeServer) =>
  client.paymentAccount.findFirst({
    where: { organizationId, provider: PROVIDER, live, goneAt: null },
    orderBy: [{ stoppedAt: { sort: 'desc', nulls: 'first' } }, { createdAt: 'desc' }],
  });

const NEVER = ['rejected', 'unsupported'];
function stateOf(account: PaymentAccount | null): OnlinePayments['state'] {
  if (!account) return 'new';
  if (account.stoppedAt) return 'off';
  if (takenBy(account).length) return 'on';
  if ([account.cards, account.bank].every((status) => NEVER.includes(status))) return 'refused';
  return account.needsDetails ? 'details' : 'review';
}

/** Puts what Stripe says about an account in the database. */
async function readAgain(
  client: Client,
  server: StripeServer,
  account: PaymentAccount,
  now: Date,
): Promise<PaymentAccount> {
  const news = await readAccount(server, account.accountId);
  const ready = news && takenBy(news).length > 0;
  return client.paymentAccount.update({
    where: { id: account.id },
    data: {
      checkedAt: now,
      ...(news ?? { goneAt: now, stoppedAt: account.stoppedAt ?? now }),
      ...(ready && !account.readyAt && { readyAt: now }),
    },
  });
}

/** How online payments stand for a landlord. While Stripe or they have something to do, it is asked. */
export async function onlinePayments(
  organizationId: string,
  { client = db, now = new Date() }: Options = {},
): Promise<OnlinePayments> {
  const nothing = { takes: [], needsDetails: false, detailsDue: null };
  const server = stripeServer();
  if (!server) {
    const demo = isSandboxEnabled();
    return { ...nothing, state: demo ? 'demo' : 'none', test: demo };
  }
  let account = await accountOf(client, organizationId, server);
  const settled = account && ['on', 'off'].includes(stateOf(account)) && !account.needsDetails;
  const askedAt = account?.checkedAt?.getTime() ?? 0;
  if (account && !settled && now.getTime() - askedAt > FRESH_MS)
    try {
      account = await readAgain(client, server, account, now);
      if (account.goneAt) account = await accountOf(client, organizationId, server);
    } catch (error) {
      // What was known before is still the best there is.
      console.error('A payment account could not be checked', error);
    }
  return {
    state: stateOf(account),
    test: !server.live,
    takes: account ? wantedBy(takenBy(account), await paymentSettings(organizationId, client)) : [],
    needsDetails: account?.needsDetails ?? false,
    detailsDue: account?.detailsDue ?? null,
  };
}

/** What is left to do for them, going by what is known. Null where this server can't take payments. */
export async function onlineStep(
  organizationId: string,
  { client = db }: Options = {},
): Promise<OnlineStep | null> {
  const server = stripeServer();
  if (!server) return null;
  const account = await accountOf(client, organizationId, server);
  if (!account) return { step: 'new', due: null };
  const waits = account.needsDetails && !['off', 'refused'].includes(stateOf(account));
  return {
    step: waits ? 'details' : 'done',
    due: (waits && account.detailsDue?.toISOString().slice(0, 10)) || null,
  };
}

/** Gives them an account, or the one back that they switched off. False where this server can't. */
export async function setUpOnline(
  { organizationId, email }: { organizationId: string; email: string },
  { client = db, now = new Date() }: Options = {},
): Promise<boolean> {
  const server = stripeServer();
  if (!server) return false;
  await client.$transaction(async (tx) => {
    // Pressed twice, or by two people, it is still one account.
    await lock(tx, `payment-account:${organizationId}`);
    const known = await accountOf(tx, organizationId, server);
    const back = known?.stoppedAt ? await readAgain(tx, server, known, now) : known;
    if (back && !back.goneAt) {
      if (back.stoppedAt)
        await tx.paymentAccount.update({ where: { id: back.id }, data: { stoppedAt: null } });
      return;
    }
    const { name } = await tx.organization.findUniqueOrThrow({
      where: { id: organizationId },
      select: { name: true },
    });
    const before = await tx.paymentAccount.count({
      where: { organizationId, provider: PROVIDER, live: server.live },
    });
    const accountId = await openAccount(server, { organizationId, name, email, before });
    await tx.paymentAccount.create({
      data: {
        organizationId,
        provider: PROVIDER,
        accountId,
        live: server.live,
        createdAt: now,
      },
    });
  }, ONE_AT_A_TIME);
  return true;
}

/** Tenants can't pay online from now on. What they paid before stays as it is. */
export async function stopOnline(
  organizationId: string,
  { client = db, now = new Date() }: Options = {},
): Promise<void> {
  const server = stripeServer();
  if (server)
    await client.paymentAccount.updateMany({
      where: { organizationId, provider: PROVIDER, live: server.live, stoppedAt: null },
      data: { stoppedAt: now },
    });
}

/** Stripe's page for their details. Null while they have no account in use. */
export async function onlineDetailsPage(
  organizationId: string,
  { again, done }: { again: string; done: string },
  { client = db }: Options = {},
): Promise<string | null> {
  const server = stripeServer();
  const account = server && (await accountOf(client, organizationId, server));
  if (!server || !account || account.stoppedAt) return null;
  return detailsPage(server, account.accountId, { again, done });
}

/** Asks about one account, because Stripe says that something changed. */
export async function askAboutAccount(
  accountId: string,
  { client = db, now = new Date() }: Options = {},
): Promise<void> {
  const server = stripeServer();
  const account =
    server &&
    (await client.paymentAccount.findFirst({
      where: { accountId, live: server.live, goneAt: null },
    }));
  if (server && account) await readAgain(client, server, account, now);
}

/** The landlord disconnected the app from it. Stripe says so once, and nothing about it after that. */
export async function loseAccount(
  accountId: string,
  { client = db, now = new Date() }: Options = {},
): Promise<void> {
  await client.$transaction([
    client.paymentAccount.updateMany({
      where: { accountId, stoppedAt: null },
      data: { stoppedAt: now },
    }),
    client.paymentAccount.updateMany({
      where: { accountId, goneAt: null },
      data: { goneAt: now },
    }),
  ]);
}

/**
 * Asks about the accounts in use: every time while something is missing, and else once a day. Stripe
 * says by itself when something changes, but a server can be off just then.
 */
export async function askAboutAccounts({
  client = db,
  now = new Date(),
  organizationId: only,
}: Options & {
  /** Only this landlord's. */
  organizationId?: string;
} = {}): Promise<void> {
  const server = stripeServer();
  if (!server) return;
  const accounts = await client.paymentAccount.findMany({
    where: {
      ...(only && { organizationId: only }),
      provider: PROVIDER,
      live: server.live,
      stoppedAt: null,
      OR: [
        { checkedAt: null },
        { checkedAt: { lte: new Date(now.getTime() - DAY_MS) } },
        { needsDetails: true },
        { cards: 'pending' },
        { bank: 'pending' },
      ],
    },
    orderBy: [{ checkedAt: { sort: 'asc', nulls: 'first' } }, { id: 'asc' }],
  });
  // Until there is an answer, what was known counts.
  await askEach(
    accounts,
    ({ id }) => id,
    (account) => readAgain(client, server, account, now),
  );
}
