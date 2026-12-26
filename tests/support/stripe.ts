import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import Stripe from 'stripe';

/**
 * Stands in for Stripe: its answers, its pages and its reports, as far as the app uses them. It keeps the
 * rules of Stripe's that a mistake in the app would break: every landlord's account sees only what is in
 * it, a request that is sent twice counts once, and a payment from a bank takes its time.
 */

export const STRIPE_KEY = 'sk_test_stand_in';
export const STRIPE_SECRET = 'whsec_stand_in';
const VERSION = '2026-12-16.endive';

/** What a tenant can add on Stripe's page, and what becomes of a payment with it. */
const CHOICES = {
  visa: { type: 'card', brand: 'visa', last4: '4242' },
  debit: { type: 'card', brand: 'visa', last4: '5556', funding: 'debit' },
  /** Can be added, but never pays. */
  declined: { type: 'card', brand: 'visa', last4: '0341', fails: ['card_declined', 'declined'] },
  empty: {
    type: 'card',
    brand: 'mastercard',
    last4: '9995',
    fails: ['card_declined', 'insufficient_funds'],
  },
  /** Its bank wants to ask the tenant every time. */
  asks: {
    type: 'card',
    brand: 'visa',
    last4: '3184',
    fails: ['authentication_required', 'authentication_required'],
  },
  bank: { type: 'us_bank_account', brand: 'Test Bank', last4: '6789' },
  /** A bank that can't confirm the account at once. */
  slow: { type: 'us_bank_account', brand: 'Slow Bank', last4: '1116' },
} as const satisfies Record<
  string,
  {
    type: string;
    brand: string;
    last4: string;
    /** A card is a credit card, unless it says something else. */
    funding?: string;
    fails?: readonly [code: string, reason: string];
  }
>;
export type Choice = keyof typeof CHOICES;

type Method = Pick<Stripe.PaymentMethod, 'id' | 'type'> & {
  object: 'payment_method';
  customer: string | null;
  card?: { brand: string; display_brand: string; last4: string; funding: string };
  us_bank_account?: { bank_name: string; last4: string };
};
type Setup = Pick<Stripe.SetupIntent, 'id' | 'status'> & {
  object: 'setup_intent';
  payment_method: string;
  next_action: {
    type: 'verify_with_microdeposits';
    verify_with_microdeposits: { hosted_verification_url: string };
  } | null;
};
type Session = Pick<Stripe.Checkout.Session, 'id' | 'url' | 'metadata'> & {
  object: 'checkout.session';
  customer: string | null;
  setup_intent: string | null;
  success_url: string;
  cancel_url: string;
  allowed: string[];
};
type Intent = Pick<
  Stripe.PaymentIntent,
  'id' | 'amount' | 'created' | 'description' | 'metadata' | 'status'
> & {
  object: 'payment_intent';
  customer: string | null;
  payment_method: string;
  latest_charge: string | null;
  last_payment_error: { type: string; code: string; decline_code?: string } | null;
};
type Refund = Pick<Stripe.Refund, 'id' | 'amount' | 'metadata' | 'status'> & {
  object: 'refund';
  payment_intent: string;
};
type Dispute = Pick<Stripe.Dispute, 'id' | 'amount' | 'status'> & {
  object: 'dispute';
  payment_intent: string;
  balance_transactions: { amount: number }[];
};

type Endpoint = Pick<
  Stripe.WebhookEndpoint,
  'id' | 'url' | 'enabled_events' | 'metadata' | 'status' | 'api_version'
> & { object: 'webhook_endpoint'; connect: boolean };

type Capability = 'active' | 'pending' | 'restricted' | 'rejected' | 'unsupported';
class Account {
  cards: Capability = 'pending';
  bank: Capability = 'pending';
  /** What Stripe waits for, and by when. */
  needs: { from: 'user' | 'stripe'; when: 'currently_due' | 'eventually_due' | 'past_due' }[] = [
    { from: 'user', when: 'currently_due' },
  ];
  due: string | null = null;
  closed = false;
  /** False once the landlord disconnected the app from it. */
  connected = true;
  readonly customers = new Set<string>();
  readonly sessions = new Map<string, Session>();
  readonly setups = new Map<string, Setup>();
  readonly methods = new Map<string, Method>();
  readonly intents = new Map<string, Intent>();
  readonly refunds: Refund[] = [];
  readonly disputes: Dispute[] = [];
  constructor(
    readonly id: string,
    readonly about: Record<string, unknown>,
  ) {}
}

/** A form's names say where a value belongs: `metadata[tenantId]`, `expand[0]`. */
type Params = { [name: string]: string | Params | undefined };
function paramsOf(text: string): Params {
  const all: Params = {};
  for (const [name, value] of new URLSearchParams(text)) {
    const path = name.split(/[[\]]+/).filter(Boolean);
    let at = all;
    for (const part of path.slice(0, -1)) at = (at[part] ??= {}) as Params;
    at[path.at(-1)!] = value;
  }
  return all;
}
const textOf = (value: Params[string]) => (typeof value === 'string' ? value : null);
const listOf = (value: Params[string]) =>
  typeof value === 'object' ? Object.values(value).map(String) : [];
const wordsOf = (value: Params[string]) =>
  (typeof value === 'object' ? value : {}) as Stripe.Metadata;

class Refusal extends Error {
  constructor(
    readonly status: number,
    readonly error: Record<string, unknown>,
  ) {
    super(String(error.message ?? error.code));
  }
}
const invalid = (message: string, more: Record<string, unknown> = {}, status = 400) =>
  new Refusal(status, { type: 'invalid_request_error', message, ...more });
const missing = (what: string, param: string) =>
  invalid(`No such ${what}`, { code: 'resource_missing', param }, 404);

type Ask = { params: Params; json: Record<string, unknown>; account: Account | null };

export async function startStripe({
  port = 0,
  reportTo = null,
  now = () => new Date(),
}: { port?: number; reportTo?: string | null; now?: () => Date } = {}) {
  const accounts = new Map<string, Account>();
  const replays = new Map<string, { asked: string; status: number; body: unknown }>();
  /** Every request that it answered, like "POST /v1/refunds", in whose account, and with what. */
  const asked: { what: string; account: string | null; params: Params }[] = [];
  const events: Stripe.Event[] = [];
  /** The addresses that it was asked to report to. */
  const endpoints: Endpoint[] = [];
  const state = {
    /** Nobody can reach it. */
    away: false,
    /** So many of the next answers get lost. What was asked for happens all the same. */
    losing: 0,
  };
  let made = 0;
  const newId = (kind: string) => `${kind}_${++made}x${Math.random().toString(36).slice(2, 10)}`;
  let url = '';

  // ------------------------------------------------------------------------------- what it shows

  const accountShown = (one: Account, include: string[]) => ({
    id: one.id,
    object: 'v2.core.account',
    livemode: false,
    ...(one.closed && { closed: true }),
    // What isn't asked for isn't shown.
    configuration: include.includes('configuration.merchant')
      ? {
          merchant: {
            capabilities: {
              card_payments: { status: one.cards },
              ach_debit_payments: { status: one.bank },
            },
          },
        }
      : null,
    requirements: include.includes('requirements')
      ? {
          entries: one.needs.map(({ from, when }) => ({
            awaiting_action_from: from,
            minimum_deadline: { status: when },
          })),
          summary: one.due
            ? { minimum_deadline: { status: 'currently_due', time: one.due } }
            : null,
        }
      : null,
  });
  const goneOf = (one: Account, intent: Intent) => ({
    refunded: one.refunds
      .filter(({ payment_intent, status }) => payment_intent === intent.id && status !== 'failed')
      .reduce((sum, { amount }) => sum + amount, 0),
    disputed: one.disputes.some(({ payment_intent }) => payment_intent === intent.id),
  });
  const intentShown = (one: Account, intent: Intent, expand: string[]) => {
    const { refunded, disputed } = goneOf(one, intent);
    return {
      ...intent,
      latest_charge:
        intent.latest_charge && expand.includes('latest_charge')
          ? {
              id: intent.latest_charge,
              object: 'charge',
              amount: intent.amount,
              amount_refunded: refunded,
              refunded: refunded === intent.amount,
              disputed,
              payment_intent: intent.id,
            }
          : intent.latest_charge,
    };
  };
  const setupShown = (one: Account, setup: Setup, all: boolean) => ({
    ...setup,
    payment_method: all ? one.methods.get(setup.payment_method)! : setup.payment_method,
  });
  const listed = <T extends { id: string }>(all: T[], { limit, starting_after }: Params) => {
    const newest = all.toReversed();
    const from = starting_after ? newest.findIndex(({ id }) => id === starting_after) + 1 : 0;
    const size = Number(limit ?? 10);
    if (size > 100) throw invalid('This value must be at most 100', { param: 'limit' });
    return {
      object: 'list',
      data: newest.slice(from, from + size),
      has_more: newest.length > from + size,
    };
  };

  // ------------------------------------------------------------------------------------- reports

  const report = async (type: Stripe.Event['type'], one: Account, object: object) => {
    const event = {
      id: newId('evt'),
      object: 'event',
      account: one.id,
      api_version: VERSION,
      created: Math.floor(now().getTime() / 1000),
      livemode: false,
      type,
      data: { object: structuredClone(object) },
    } as unknown as Stripe.Event;
    events.push(event);
    if (reportTo) {
      const { ok, status } = await fetch(reportTo, { method: 'POST', ...signed(event) });
      if (!ok) throw new Error(`${reportTo} answered a report of ${type} with ${status}`);
    }
    return event;
  };

  // ------------------------------------------------------------------------- what the app asks for

  const inside = ({ account }: Ask) => {
    if (!account) throw invalid('This belongs in an account');
    return account;
  };
  const intentOf = (one: Account, id: string | null) => {
    const intent = one.intents.get(id ?? '');
    if (!intent) throw missing('payment_intent', 'intent');
    return intent;
  };

  function pay(ask: Ask) {
    const one = inside(ask);
    const { params } = ask;
    const method = one.methods.get(textOf(params.payment_method) ?? '');
    if (!method) throw missing('PaymentMethod', 'payment_method');
    if (params.confirm !== 'true') throw invalid('Only payments that are confirmed at once');
    if (!method.customer)
      throw invalid('It was detached from a Customer. It may not be used again.');
    if (textOf(params.customer) !== method.customer)
      throw invalid('The payment method belongs to a Customer', { param: 'payment_method' });
    if (!listOf(params.allowed_payment_method_types).includes(method.type))
      throw invalid('A payment method of this type is not allowed', { param: 'payment_method' });
    if (one[method.type === 'card' ? 'cards' : 'bank'] !== 'active')
      throw invalid('This account can’t take such payments yet', { code: 'capability_missing' });
    if ([...one.setups.values()].some((s) => s.payment_method === method.id && s.next_action))
      throw invalid('This bank account has not been verified', { code: 'bank_account_unverified' });
    const chosen = Object.values(CHOICES).find(
      ({ last4 }) => last4 === (method.card ?? method.us_bank_account)!.last4,
    );
    const fails = chosen && 'fails' in chosen ? chosen.fails : null;
    const intent: Intent = {
      id: newId('pi'),
      object: 'payment_intent',
      amount: Number(params.amount),
      created: Math.floor(now().getTime() / 1000),
      customer: method.customer,
      description: textOf(params.description),
      metadata: wordsOf(params.metadata),
      payment_method: method.id,
      latest_charge: newId('ch'),
      status: fails
        ? 'requires_payment_method'
        : method.type === 'card'
          ? 'succeeded'
          : 'processing',
      last_payment_error: fails && { type: 'card_error', code: fails[0], decline_code: fails[1] },
    };
    one.intents.set(intent.id, intent);
    if (intent.status !== 'processing')
      void report(
        fails ? 'payment_intent.payment_failed' : 'payment_intent.succeeded',
        one,
        intent,
      ).catch(() => {});
    if (fails)
      throw new Refusal(402, {
        ...intent.last_payment_error,
        message: fails[1],
        payment_intent: intent,
      });
    return intentShown(one, intent, []);
  }

  function refund(
    one: Account,
    intent: Intent,
    amount: number | null,
    metadata: Stripe.Metadata = {},
  ) {
    if (intent.status !== 'succeeded') throw invalid('This payment has not arrived');
    const { refunded, disputed } = goneOf(one, intent);
    const left = intent.amount - refunded;
    if (disputed) throw invalid('It has been charged back', { code: 'charge_disputed' });
    if (!left) throw invalid('It has already been refunded', { code: 'charge_already_refunded' });
    if ((amount ?? left) > left) throw invalid('More than is left of it', { param: 'amount' });
    const made: Refund = {
      id: newId('re'),
      object: 'refund',
      amount: amount ?? left,
      metadata,
      // A bank takes its time for this as well.
      status: one.methods.get(intent.payment_method)?.type === 'card' ? 'succeeded' : 'pending',
      payment_intent: intent.id,
    };
    one.refunds.push(made);
    void report('refund.created', one, made).catch(() => {});
    return made;
  }

  const routes: [method: string, path: RegExp, answer: (ask: Ask, id: string) => object][] = [
    [
      'POST',
      /^\/v2\/core\/accounts$/,
      ({ json }) => {
        const one = new Account(newId('acct'), json);
        accounts.set(one.id, one);
        return accountShown(one, []);
      },
    ],
    [
      'GET',
      /^\/v2\/core\/accounts\/(\w+)$/,
      ({ params }, id) => {
        const one = accounts.get(id);
        if (!one) throw invalid('No such account', { code: 'not_found' }, 404);
        if (!one.connected) throw noAccess(id);
        return accountShown(one, listOf(params.include));
      },
    ],
    [
      'POST',
      /^\/v2\/core\/account_links$/,
      ({ json }) => {
        const one = accounts.get(String(json.account));
        if (!one) throw invalid('No such account', { code: 'not_found' }, 404);
        const use = json.use_case as { account_onboarding: { return_url: string } };
        const back = encodeURIComponent(use.account_onboarding.return_url);
        return { object: 'v2.core.account_link', url: `${url}/details/${one.id}?back=${back}` };
      },
    ],
    [
      'POST',
      /^\/v1\/checkout\/sessions$/,
      (ask) => {
        const one = inside(ask);
        const { params } = ask;
        if (params.mode !== 'setup')
          throw invalid('Only pages to add something', { param: 'mode' });
        const customer = textOf(params.customer);
        if (customer && !one.customers.has(customer)) throw missing('customer', 'customer');
        if (customer && params.customer_creation) throw invalid('Either a customer or a new one');
        const id = newId('cs_test');
        const session: Session = {
          id,
          object: 'checkout.session',
          url: `${url}/checkout/${one.id}/${id}`,
          customer,
          metadata: wordsOf(params.metadata),
          setup_intent: null,
          success_url: textOf(params.success_url)!,
          cancel_url: textOf(params.cancel_url)!,
          allowed: listOf(params.allowed_payment_method_types),
        };
        one.sessions.set(id, session);
        return session;
      },
    ],
    [
      'GET',
      /^\/v1\/checkout\/sessions\/(\w+)$/,
      (ask, id) => {
        const one = inside(ask);
        const session = one.sessions.get(id);
        if (!session) throw missing('checkout.session', 'session');
        const setup = one.setups.get(session.setup_intent ?? '');
        const expand = listOf(ask.params.expand);
        const all = expand.includes('setup_intent.payment_method');
        return {
          ...session,
          setup_intent: setup && all ? setupShown(one, setup, true) : (setup?.id ?? null),
        };
      },
    ],
    [
      'GET',
      /^\/v1\/setup_intents\/(\w+)$/,
      (ask, id) => {
        const setup = inside(ask).setups.get(id);
        if (!setup) throw missing('setupintent', 'intent');
        return setupShown(inside(ask), setup, listOf(ask.params.expand).includes('payment_method'));
      },
    ],
    [
      'GET',
      /^\/v1\/payment_methods\/(\w+)$/,
      (ask, id) => {
        const method = inside(ask).methods.get(id);
        if (!method) throw missing('PaymentMethod', 'payment_method');
        return method;
      },
    ],
    [
      'POST',
      /^\/v1\/payment_methods\/(\w+)\/detach$/,
      (ask, id) => {
        const method = inside(ask).methods.get(id);
        if (!method) throw missing('PaymentMethod', 'payment_method');
        if (!method.customer) throw invalid('It is not attached to a customer');
        method.customer = null;
        void report('payment_method.detached', inside(ask), method).catch(() => {});
        return method;
      },
    ],
    ['POST', /^\/v1\/payment_intents$/, pay],
    [
      'GET',
      /^\/v1\/payment_intents\/(\w+)$/,
      (ask, id) => intentShown(inside(ask), intentOf(inside(ask), id), listOf(ask.params.expand)),
    ],
    [
      'GET',
      /^\/v1\/payment_intents$/,
      (ask) => {
        const { params } = ask;
        const since = Number(typeof params.created === 'object' ? params.created.gte : 0);
        const all = [...inside(ask).intents.values()].filter(
          ({ created, customer }) =>
            created >= since && (!params.customer || customer === params.customer),
        );
        return { url: '/v1/payment_intents', ...listed(all, params) };
      },
    ],
    [
      'POST',
      /^\/v1\/refunds$/,
      (ask) => {
        const { params } = ask;
        const one = inside(ask);
        const amount = params.amount === undefined ? null : Number(params.amount);
        const intent = intentOf(one, textOf(params.payment_intent));
        return refund(one, intent, amount, wordsOf(params.metadata));
      },
    ],
    [
      'GET',
      /^\/v1\/(refunds|disputes)$/,
      (ask, what) =>
        listed(
          (inside(ask)[what as 'refunds' | 'disputes'] as (Refund | Dispute)[]).filter(
            ({ payment_intent }) => payment_intent === ask.params.payment_intent,
          ),
          ask.params,
        ),
    ],
    ['GET', /^\/v1\/webhook_endpoints$/, ({ params }) => listed(endpoints, params)],
    [
      'POST',
      /^\/v1\/webhook_endpoints$/,
      ({ params }) => {
        const made: Endpoint = {
          id: newId('we'),
          object: 'webhook_endpoint',
          url: textOf(params.url)!,
          connect: params.connect === 'true',
          enabled_events: listOf(params.enabled_events),
          api_version: textOf(params.api_version),
          metadata: wordsOf(params.metadata),
          status: 'enabled',
        };
        endpoints.push(made);
        // It is told this once.
        return { ...made, secret: STRIPE_SECRET };
      },
    ],
    [
      'POST',
      /^\/v1\/webhook_endpoints\/(\w+)$/,
      ({ params }, id) => {
        const its = endpoints.find((one) => one.id === id);
        if (!its) throw missing('webhook_endpoint', 'id');
        its.enabled_events = listOf(params.enabled_events);
        if (params.disabled) its.status = params.disabled === 'true' ? 'disabled' : 'enabled';
        return its;
      },
    ],
  ];

  const noAccess = (id: string) =>
    invalid(
      `The provided key does not have access to account ${id}`,
      { code: 'account_invalid' },
      403,
    );

  // ----------------------------------------------------------------------------------- its pages

  /** What a tenant does on the page where they add something. Says where that leads them. */
  function choose(accountId: string, sessionId: string, choice: Choice): string {
    const one = accounts.get(accountId)!;
    const session = one.sessions.get(sessionId)!;
    const { type, brand, last4, ...more } = CHOICES[choice];
    const funding = 'funding' in more ? more.funding : 'credit';
    if (!session.allowed.includes(type)) throw new Error(`This page has no ${type}`);
    session.customer ??= newId('cus');
    one.customers.add(session.customer);
    const waits = choice === 'slow';
    const method: Method = {
      id: newId('pm'),
      object: 'payment_method',
      type,
      customer: session.customer,
      ...(type === 'card'
        ? { card: { brand, display_brand: brand, last4, funding } }
        : { us_bank_account: { bank_name: brand, last4 } }),
    };
    one.methods.set(method.id, method);
    const id = newId('seti');
    one.setups.set(id, {
      id,
      object: 'setup_intent',
      status: waits ? 'requires_action' : 'succeeded',
      payment_method: method.id,
      next_action: waits
        ? {
            type: 'verify_with_microdeposits',
            verify_with_microdeposits: {
              hosted_verification_url: `${url}/deposits/${one.id}/${id}`,
            },
          }
        : null,
    });
    session.setup_intent = id;
    return session.success_url.replace('{CHECKOUT_SESSION_ID}', sessionId);
  }

  /** The landlord tells Stripe who they are, and it has no more questions. */
  async function finishDetails(accountId: string) {
    const one = accounts.get(accountId)!;
    Object.assign(one, { needs: [], due: null, cards: 'active', bank: 'active' });
    return report('account.updated', one, { id: one.id, object: 'account' });
  }

  /** The tenant says how much the small deposits were. */
  async function confirmDeposits(accountId: string, setupId: string) {
    const one = accounts.get(accountId)!;
    const setup = one.setups.get(setupId)!;
    Object.assign(setup, { status: 'succeeded', next_action: null });
    return report('setup_intent.succeeded', one, setup);
  }

  const page = (title: string, links: [name: string, href: string][]) =>
    `<!doctype html><html lang="en"><title>${title}</title><h1>${title}</h1>` +
    links.map(([name, href]) => `<p><a href="${href}">${name}</a></p>`).join('');

  async function visit({
    pathname,
    searchParams,
  }: URL): Promise<{ html: string } | { to: string }> {
    const [, what, accountId, id, choice] = pathname.split('/');
    if (what === 'details') {
      const back = searchParams.get('back')!;
      if (id !== 'done')
        return {
          html: page('Your details', [
            ['Finish', `/details/${accountId}/done?back=${encodeURIComponent(back)}`],
            ['Later', back],
          ]),
        };
      await finishDetails(accountId);
      return { to: back };
    }
    const one = accounts.get(accountId);
    if (what === 'checkout' && one) {
      if (choice) return { to: choose(accountId, id, choice as Choice) };
      const session = one.sessions.get(id)!;
      const fitting = Object.entries(CHOICES).filter(([, { type }]) =>
        session.allowed.includes(type),
      );
      return {
        html: page('Add something to pay with', [
          ...fitting.map(([name, { brand, last4 }]): [string, string] => [
            `${brand} ${last4}`,
            `${pathname}/${name}`,
          ]),
          ['Back', session.cancel_url],
        ]),
      };
    }
    if (what === 'deposits' && one) {
      if (choice) await confirmDeposits(accountId, id);
      return {
        html: page(
          choice ? 'Confirmed' : 'Small deposits',
          choice ? [] : [['Confirm', `${pathname}/done`]],
        ),
      };
    }
    throw missing('page', 'path');
  }

  // --------------------------------------------------------------------------------- the server

  const textIn = async (request: IncomingMessage) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    return Buffer.concat(chunks).toString();
  };

  async function answer(request: IncomingMessage): Promise<{ status: number; body: unknown }> {
    const { pathname, search } = new URL(request.url!, url);
    const { headers, method } = request;
    if (headers.authorization !== `Bearer ${STRIPE_KEY}`)
      throw invalid('Invalid API Key provided', {}, 401);
    if (headers['stripe-version'] !== VERSION) throw invalid('Another version of the API');
    const accountId = headers['stripe-account'] as string | undefined;
    const account = accountId ? accounts.get(accountId) : null;
    if (accountId && !account?.connected) throw noAccess(accountId);
    const text = method === 'POST' ? await textIn(request) : search.slice(1);
    const isJson = method === 'POST' && headers['content-type']?.startsWith('application/json');
    const route = routes.find(([its, path]) => its === method && path.test(pathname));
    if (!route) throw invalid(`Unrecognized request URL ${method} ${pathname}`, {}, 404);
    const ask: Ask = {
      params: isJson ? {} : paramsOf(text),
      json: isJson && text ? JSON.parse(text) : {},
      account: account ?? null,
    };
    asked.push({ what: `${method} ${pathname}`, account: accountId ?? null, params: ask.params });
    const reply = () => ({ status: 200, body: route[2](ask, route[1].exec(pathname)![1]) });

    // Sent twice with the same key, a request counts once and gets the same answer.
    const key = method === 'POST' && headers['idempotency-key'];
    if (!key) return reply();
    const known = replays.get(`${accountId} ${key}`);
    const now = `${pathname} ${text}`;
    if (known && known.asked !== now)
      throw new Refusal(400, {
        type: 'idempotency_error',
        message: 'Another request had this key',
      });
    if (known) return known;
    let first: { status: number; body: unknown };
    try {
      first = reply();
    } catch (error) {
      // What it wouldn't even begin with can be put right and sent again.
      if (!(error instanceof Refusal) || error.status !== 402) throw error;
      first = { status: error.status, body: { error: error.error } };
    }
    replays.set(`${accountId} ${key}`, { asked: now, ...first });
    return first;
  }

  async function serve(request: IncomingMessage, response: ServerResponse) {
    if (state.away) return request.socket.destroy();
    const send = (status: number, body: unknown) => {
      if (state.losing > 0) {
        state.losing--;
        return request.socket.destroy();
      }
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    try {
      if (!/^\/v[12]\//.test(request.url!)) {
        const shown = await visit(new URL(request.url!, url));
        if ('to' in shown) response.writeHead(303, { location: shown.to }).end();
        else response.writeHead(200, { 'content-type': 'text/html' }).end(shown.html);
        return;
      }
      const { status, body } = await answer(request);
      send(status, body);
    } catch (error) {
      if (error instanceof Refusal) send(error.status, { error: error.error });
      else {
        console.error(error);
        send(500, { error: { type: 'api_error', message: String(error) } });
      }
    }
  }

  const server = createServer((request, response) => void serve(request, response));
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    url,
    /** What the app's server needs to know to ask this instead of Stripe. */
    env: {
      STRIPE_SECRET_KEY: STRIPE_KEY,
      STRIPE_API_BASE: url,
      STRIPE_WEBHOOK_SECRET: STRIPE_SECRET,
    },
    state,
    asked,
    events,
    accounts,
    endpoints,
    report,
    choose,
    finishDetails,
    confirmDeposits,

    /** The page that the app sent somebody to, as the ids that it is about. */
    pageOf: (address: string) => {
      const [, , accountId, id] = new URL(address).pathname.split('/');
      return { accountId, id };
    },
    /** What a bank says about a payment some days later. */
    async settle(accountId: string, intentId: string, failure?: string) {
      const one = accounts.get(accountId)!;
      const intent = intentOf(one, intentId);
      if (failure) {
        intent.status = 'requires_payment_method';
        intent.last_payment_error = { type: 'invalid_request_error', code: failure };
      } else intent.status = 'succeeded';
      const type = failure ? 'payment_intent.payment_failed' : 'payment_intent.succeeded';
      return report(type, one, intent);
    },
    /** The landlord gives money back in Stripe's own dashboard. */
    async refund(accountId: string, intentId: string, amount?: number) {
      const one = accounts.get(accountId)!;
      return refund(one, intentOf(one, intentId), amount ?? null);
    },
    /** The tenant's bank couldn't take a refund: the money is the landlord's again. */
    async refundFails(accountId: string, refundId: string) {
      const one = accounts.get(accountId)!;
      const its = one.refunds.find(({ id }) => id === refundId)!;
      its.status = 'failed';
      return report('refund.failed', one, its);
    },
    /** The tenant tells their bank that they didn't agree to a payment. */
    async dispute(
      accountId: string,
      intentId: string,
      {
        amount,
        asks = false,
      }: { amount?: number; /** The bank only asks about it for now. */ asks?: boolean } = {},
    ) {
      const one = accounts.get(accountId)!;
      const intent = intentOf(one, intentId);
      const its: Dispute = {
        id: newId('du'),
        object: 'dispute',
        amount: amount ?? intent.amount,
        status: asks ? 'warning_needs_response' : 'needs_response',
        payment_intent: intentId,
        balance_transactions: asks ? [] : [{ amount: -(amount ?? intent.amount) }],
      };
      one.disputes.push(its);
      return { id: its.id, event: await report('charge.dispute.created', one, its) };
    },
    /** The bank agrees with the landlord, and the money comes back. */
    async winDispute(accountId: string, disputeId: string) {
      const one = accounts.get(accountId)!;
      const its = one.disputes.find(({ id }) => id === disputeId)!;
      its.status = 'won';
      its.balance_transactions.push({ amount: its.amount });
      return report('charge.dispute.closed', one, its);
    },
    async close() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
export type StripeStandIn = Awaited<ReturnType<typeof startStripe>>;

/** An event as Stripe sends it. */
export function signed(event: Stripe.Event, secret = STRIPE_SECRET) {
  const payload = JSON.stringify(event);
  const signature = Stripe.webhooks.generateTestHeaderString({ payload, secret });
  return {
    headers: { 'content-type': 'application/json', 'stripe-signature': signature },
    body: payload,
  };
}
