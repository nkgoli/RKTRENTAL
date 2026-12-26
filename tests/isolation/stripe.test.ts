import './mocks';
import type Stripe from 'stripe';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { GET as openStripe } from '@/app/(manager)/payments/online/route';
import { setOnlineAction } from '@/app/(manager)/payments/settings/actions';
import { GET as added } from '@/app/(tenant)/pay/methods/added/route';
import { POST as pay } from '@/app/(tenant)/pay/submit/route';
import { POST as run } from '@/app/api/notifications/run/route';
import { POST as reports } from '@/app/api/webhooks/stripe/route';
import { askAboutPayments } from '@/lib/ledger/unanswered';
import { askAboutAccounts, setUpOnline } from '@/lib/payments/accounts';
import { addMethodPage, askAboutMethods, keepAddedMethod } from '@/lib/payments/methods';
import { stripeServer } from '@/lib/providers/stripe/server';
import { loadTenantPayView, payRent } from '@/lib/tenant-pay';
import { signed, startStripe, type Choice, type StripeStandIn } from '../support/stripe';
import { attempt, begin, db, end, happens, keepFiles, ORIGIN } from './frame';
import { completeLandlord, type Office } from './landlord';
import { form, get, post } from './suite';

/**
 * Two landlords who both have their own account at Stripe, and what Stripe says about each of them. At
 * Stripe, one key opens all accounts: so it is up to the app to ask for the right one.
 */
const start = Date.now();
let now = new Date(start);
let stripe: StripeStandIn;

type Connected = Office & {
  accountId: string;
  session: string;
  paid: Record<'arrived' | 'coming' | 'lost', string>;
  intent: Record<'arrived' | 'coming', string>;
  saved: Record<'card' | 'bank' | 'slow', string>;
};
let ours: Connected;
let theirs: Connected;

/** A landlord with an account that works, and with Tess, who pays into it. */
async function connected(word: string): Promise<Connected> {
  const of = await completeLandlord(db, word, now);
  const { organizationId } = of;
  await db.paymentAccount.deleteMany({ where: { organizationId } });
  await setUpOnline({ organizationId, email: `mona@${word}.example` }, { now });
  const { accountId } = await db.paymentAccount.findFirstOrThrow({ where: { organizationId } });
  await stripe.finishDetails(accountId);
  await askAboutAccounts({ organizationId, now });

  const tess = { organizationId, tenantId: of.tenant.tess };
  const visit = async (choice: Choice) => {
    const type = ['bank', 'slow'].includes(choice) ? 'ach' : 'card';
    const page = await addMethodPage(tess, { type, back: '/pay', origin: () => ORIGIN });
    const { id } = stripe.pageOf(page!);
    stripe.choose(accountId, id, choice);
    return id;
  };
  const add = async (choice: Choice) => (await keepAddedMethod(tess, await visit(choice)))!.id;
  const saved = { card: await add('visa'), bank: await add('bank'), slow: await add('slow') };
  // What they pay belongs to one day, and each payment to a moment of its own.
  const paying = async (paymentMethodId: string, amountCents: number) => {
    now = new Date(now.getTime() + 1);
    const { paymentId } = await payRent(
      { ...tess, leaseId: of.lease.signed, amountCents, paymentMethodId },
      { client: db, now },
    );
    const { providerReference } = await db.payment.findUniqueOrThrow({ where: { id: paymentId } });
    return { paymentId, intentId: providerReference! };
  };
  const arrived = await paying(saved.card, 4_100);
  const coming = await paying(saved.bank, 4_200);
  // Both tries of Stripe's library get no answer.
  stripe.state.losing = 2;
  const lost = await paying(saved.card, 4_300);
  return {
    ...of,
    accountId,
    saved,
    /** She has been on Stripe's page once more, and isn't back yet. */
    session: await visit('declined'),
    paid: { arrived: arrived.paymentId, coming: coming.paymentId, lost: lost.paymentId },
    intent: { arrived: arrived.intentId, coming: coming.intentId },
  };
}

const answers = (event: Stripe.Event) => () =>
  reports(new Request(`${ORIGIN}/api/webhooks/stripe`, { method: 'POST', ...signed(event) }));
/** The accounts that Stripe was asked about meanwhile. */
const askedIn = async <T>(work: () => Promise<T>) => {
  stripe.asked.length = 0;
  const result = await work();
  return { result, accounts: [...new Set(stripe.asked.map(({ account }) => account))] };
};

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('two landlords at Stripe', () => {
  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    stripe = await startStripe({ now: () => new Date() });
    for (const [name, value] of Object.entries(stripe.env)) vi.stubEnv(name, value);
    await begin();
    ours = await connected('Ashquill');
    theirs = await connected('Bramblewick');
    await keepFiles();
  }, 120_000);
  afterAll(async () => {
    await end();
    await stripe.close();
  });

  it('each open, switch and see only their own account', async () => {
    const { user } = theirs;
    const nobody = [user.tenant, user.owner, null];
    for (const on of [true, false]) {
      const what = async () => {
        if (on)
          await db.paymentAccount.deleteMany({ where: { organizationId: theirs.organizationId } });
        return setOnlineAction(on);
      };
      const right = await happens(what, theirs, ours, { as: user.manager });
      expect(right).toMatchObject({ changed: ['PaymentAccount'], changedThere: [], learned: [] });
    }
    for (const as of nobody) {
      const { changed, changedThere } = await happens(() => setOnlineAction(false), theirs, ours, {
        as,
      });
      expect([changed, changedThere]).toEqual([[], []]);
    }
    const open = () =>
      openStripe(
        new Request(`${ORIGIN}/payments/online`, { headers: { host: 'rentals.example' } }),
      );
    for (const [one, other] of [
      [ours, theirs],
      [theirs, ours],
    ]) {
      const { answer, learned } = await happens(open, one, other, { as: one.user.manager });
      expect(answer).toContain(`/details/${one.accountId}`);
      expect([answer.includes(other.accountId), learned]).toEqual([false, []]);
    }
    for (const as of nobody) {
      const { result, accounts } = await askedIn(() => happens(open, theirs, ours, { as }));
      expect(result.answer).not.toContain('acct_');
      expect(accounts).toEqual([]);
    }
  });

  it('keep what a tenant adds for that tenant', async () => {
    const back = () => added(get('/pay/methods/added', { method: theirs.session }));
    const { user } = theirs;
    const right = await happens(back, theirs, ours, { as: user.tenant });
    expect(right).toMatchObject({ changed: ['PaymentMethod'], changedThere: [], learned: [] });
    // A roommate or a neighbor, somebody of another landlord, and those who don't rent.
    for (const as of [user.neighbor, ours.user.tenant, user.manager, user.owner, null]) {
      const wrong = await happens(back, ours, theirs, { as, sent: theirs.session });
      expect(wrong).toMatchObject({ changed: [], changedThere: [], learned: [] });
    }
  });

  it('are paid only with what their own tenants saved', async () => {
    const paying = (whose: Connected, paymentMethodId: string) => async () => {
      const { organizationId, tenant, lease } = whose;
      const view = await loadTenantPayView(organizationId, tenant.tess, new Date());
      const sent = {
        leaseId: lease.signed,
        asked: view?.asked ?? '',
        amount: '50',
        paymentMethodId,
        confirmPayment: 'yes',
      };
      return pay(post('/pay/submit', form(sent)));
    };
    for (const [whose, method, works] of [
      [theirs, theirs.saved.card, true],
      [theirs, ours.saved.card, false],
      [ours, theirs.saved.card, false],
      // Saved while they only made test payments.
      [theirs, theirs.method.card, false],
    ] as const) {
      const other = whose === ours ? theirs : ours;
      const { result, accounts } = await askedIn(() =>
        happens(paying(whose, method), whose, other, { as: whose.user.tenant, sent: method }),
      );
      expect(result.changed.includes('Payment')).toBe(works);
      expect(result).toMatchObject({ changedThere: [], learned: [] });
      expect(accounts).toEqual(works ? [whose.accountId] : []);
      const charged = stripe.asked.filter(({ what }) => what === 'POST /v1/payment_intents');
      expect(charged.some(({ params }) => params.amount === '5145')).toBe(works);
    }
  });

  type News = { type: string; table: string; of: (of: Connected) => Promise<Stripe.Event> };
  const account = ({ accountId }: Connected) => stripe.accounts.get(accountId)!;
  const token = async (id: string) =>
    (await db.paymentMethod.findUniqueOrThrow({ where: { id } })).providerToken;
  const news: News[] = [
    {
      type: 'setup_intent.succeeded',
      table: 'PaymentMethod',
      of: async (of) => {
        const { setupId } = await db.paymentMethod.findUniqueOrThrow({
          where: { id: of.saved.slow },
        });
        return stripe.confirmDeposits(of.accountId, setupId!);
      },
    },
    {
      type: 'payment_method.detached',
      table: 'PaymentMethod',
      of: async (of) =>
        stripe.report('payment_method.detached', account(of), { id: await token(of.saved.card) }),
    },
    {
      type: 'mandate.updated',
      table: 'PaymentMethod',
      of: async (of) =>
        stripe.report('mandate.updated', account(of), {
          id: 'mandate_1',
          status: 'inactive',
          payment_method: await token(of.saved.bank),
        }),
    },
    {
      type: 'payment_intent.succeeded',
      table: 'Payment',
      of: (of) => stripe.settle(of.accountId, of.intent.coming),
    },
    {
      type: 'payment_intent.succeeded, whose answer got lost',
      table: 'Payment',
      of: async (of) => {
        const all = [...account(of).intents.values()];
        const its = all.find(({ metadata }) => metadata.paymentId === of.paid.lost)!;
        return stripe.report('payment_intent.succeeded', account(of), its);
      },
    },
    {
      type: 'charge.refunded',
      table: 'Payment',
      of: async (of) => {
        const its = await stripe.refund(of.accountId, of.intent.arrived, 1_000);
        return stripe.report('charge.refunded', account(of), its);
      },
    },
    {
      type: 'charge.dispute.created',
      table: 'Payment',
      of: async (of) => (await stripe.dispute(of.accountId, of.intent.arrived)).event,
    },
    {
      type: 'account.updated',
      table: 'PaymentAccount',
      of: async (of) => {
        account(of).bank = 'restricted';
        return stripe.report('account.updated', account(of), { id: of.accountId });
      },
    },
    {
      type: 'account.application.deauthorized',
      table: 'PaymentAccount',
      of: (of) => stripe.report('account.application.deauthorized', account(of), { id: 'ca_1' }),
    },
  ];
  it.each(news)('hear only of their own: $type', async ({ table, of }) => {
    const event = await of(theirs);
    const right = await happens(answers(event), theirs, ours);
    expect(right.answer).toMatch(/^200[^]*"used":true/);
    expect(right.changed).toContain(table);
    expect(right).toMatchObject({ changedThere: [], learned: [] });
    if (table === 'PaymentAccount') return;
    // The same, as if it had been in our account.
    const wrong = await happens(
      answers({ ...event, account: ours.accountId } as Stripe.Event),
      ours,
      theirs,
    );
    expect(wrong).toMatchObject({ changed: [], changedThere: [], learned: [] });
    expect(wrong.answer).toMatch(/^200/);
  });

  it('can’t settle each other’s payments from their own account', async () => {
    // Whatever stands in our account is up to us. So we write their payment on one of ours.
    const written = {
      organizationId: theirs.organizationId,
      paymentId: theirs.paid.lost,
    };
    const { id } = await stripeServer()!.stripe.paymentIntents.create(
      {
        amount: 100,
        currency: 'usd',
        payment_method: await token(ours.saved.card),
        customer: account(ours).methods.get(await token(ours.saved.card))!.customer!,
        allowed_payment_method_types: ['card'],
        confirm: true,
        metadata: written,
      },
      { stripeAccount: ours.accountId },
    );
    const event = stripe.events.at(-1)!;
    expect(event).toMatchObject({ type: 'payment_intent.succeeded', data: { object: { id } } });
    const tried = await happens(answers(event), theirs, ours);
    expect(tried).toMatchObject({ changed: [], changedThere: [], learned: [] });
    expect(tried.answer).toContain('"used":false');
  });

  it('are each asked about in their own account, every hour', async () => {
    vi.setSystemTime(start + 3 * 86_400_000);
    const rounds: [string, () => Promise<unknown>][] = [
      ['PaymentAccount', () => askAboutAccounts()],
      ['PaymentMethod', () => askAboutMethods({})],
      ['Payment', () => askAboutPayments()],
    ];
    for (const of of [ours, theirs]) {
      const { setupId } = await db.paymentMethod.findUniqueOrThrow({
        where: { id: of.saved.slow },
      });
      const setup = account(of).setups.get(setupId!)!;
      if (setup.status !== 'succeeded') await stripe.confirmDeposits(of.accountId, setupId!);
    }
    for (const [table, round] of rounds) {
      const { result, accounts } = await askedIn(() => happens(round, ours, theirs));
      expect(result.changed).toContain(table);
      expect(result.changedThere).toContain(table);
      expect(result.learned).toEqual([]);
      if (table !== 'PaymentAccount')
        expect(accounts.sort()).toEqual([ours.accountId, theirs.accountId].sort());
    }
    // A manager who can't wait asks about nobody else's.
    stripe.asked.length = 0;
    const tried = await attempt(theirs.user.manager, () => run(), [
      ours.organizationId,
      theirs.organizationId,
    ]);
    expect(tried.changed(ours.organizationId)).toEqual([]);
    expect(tried.changed(theirs.organizationId)).toEqual(
      expect.arrayContaining(['Payment', 'PaymentAccount', 'PaymentMethod']),
    );
    expect(stripe.asked.length).toBeGreaterThan(3);
    expect(JSON.stringify(stripe.asked)).not.toContain(ours.accountId);
  });
});
