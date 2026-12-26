import { readFileSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { addedPath } from '@/lib/payments/paths';
import { detailsPage, openAccount, readAccount } from '@/lib/providers/stripe/accounts';
import { answerOf, backOf, isAway, isRefused } from '@/lib/providers/stripe/answers';
import { StripePaymentsProvider } from '@/lib/providers/stripe/payments';
import {
  API_VERSION,
  stripeKey,
  stripeServer,
  type StripeServer,
} from '@/lib/providers/stripe/server';
import { REPORTS, reportTo } from '@/lib/providers/stripe/webhook';
import type { PaymentMethodType } from '@/lib/providers/types';
import { startStripe, type Choice, type StripeStandIn } from '../support/stripe';

/** The app's side of Stripe, against a stand-in that keeps Stripe's rules (`tests/support/stripe.ts`). */

const NOW = new Date('2026-12-24T15:00:00.000Z');
const HOUR = 3_600_000;
const alex = { organizationId: 'org', tenantId: 'alex', name: 'Alex', email: 'alex@example.com' };
const origin = () => 'https://rent.example.com';

let stripe: StripeStandIn;
let server: StripeServer;
let clock = NOW;
beforeAll(async () => {
  stripe = await startStripe({ now: () => clock });
});
afterAll(() => stripe.close());
beforeEach(() => {
  clock = NOW;
  Object.assign(stripe.state, { away: false, losing: 0 });
  for (const [name, value] of Object.entries(stripe.env)) vi.stubEnv(name, value);
  server = stripeServer()!;
});
afterEach(() => vi.unstubAllEnvs());

let before = 0;
/** A landlord whose account can take everything. */
async function landlord() {
  const accountId = await openAccount(server, {
    organizationId: 'org',
    name: 'Harbor Homes',
    email: 'morgan@example.com',
    before: before++,
  });
  await stripe.finishDetails(accountId);
  const provider = new StripePaymentsProvider(server, accountId, ['ach', 'card']);
  /** Adds something on Stripe's page, and comes back with it. */
  const add = async (choice: Choice, payer = alex, customer: string | null = null) => {
    const type: PaymentMethodType = ['bank', 'slow'].includes(choice) ? 'ach' : 'card';
    const page = await provider.addMethod({ payer, customer, type, back: '/pay?now=1', origin });
    const { id } = stripe.pageOf(page);
    const back = stripe.choose(accountId, id, choice);
    return { page, back, id, added: await provider.addedMethod({ id, payer }) };
  };
  const pay = async (
    choice: Choice,
    {
      key = `rent-${Math.random()}`,
      paymentId = 'payment-1',
      present = true,
      amountCents = 185_000,
    } = {},
  ) => {
    const { token, type, customer } = (await add(choice)).added!;
    const asked = {
      paymentId,
      organizationId: 'org',
      about: 'Maple Court · Unit 3A',
      present,
      method: { token, type, customer },
      money: { amountCents, currency: 'usd' as const },
      key,
    };
    return { asked, answer: await provider.charge(asked) };
  };
  return { accountId, provider, add, pay, account: stripe.accounts.get(accountId)! };
}

describe('the key', () => {
  it('is one for tests or for real money, and a demo never takes real money', () => {
    const key = (STRIPE_SECRET_KEY: string | undefined, sandbox = 'true') =>
      stripeKey({ STRIPE_SECRET_KEY, ROCKETRENTAL_SANDBOX: sandbox });
    expect(key('sk_test_1')).toEqual({ key: 'sk_test_1', live: false });
    expect(key(' rk_test_1 \n')).toEqual({ key: 'rk_test_1', live: false });
    expect(key('sk_live_1')).toBeNull();
    expect(key('sk_live_1', 'false')).toEqual({ key: 'sk_live_1', live: true });
    expect(key('rk_live_1', 'false')).toEqual({ key: 'rk_live_1', live: true });
    for (const other of [undefined, '', 'pk_test_1', 'sk_1', 'whsec_1', 'test'])
      expect(key(other, 'false')).toBeNull();
  });

  it('goes to Stripe and nowhere else when it is for real money', () => {
    const host = (STRIPE_SECRET_KEY: string) => {
      const { stripe: client } = stripeServer({
        STRIPE_SECRET_KEY,
        STRIPE_API_BASE: 'http://127.0.0.1:1',
        ROCKETRENTAL_SANDBOX: 'false',
      })!;
      return client.getApiField('host');
    };
    expect(host('sk_live_1')).toBe('api.stripe.com');
    expect(host('sk_test_1')).toBe('127.0.0.1');
  });
});

describe('a landlord’s account', () => {
  it('is opened once, and with their name and address', async () => {
    const asked = {
      organizationId: 'org-1',
      name: 'Harbor Homes',
      email: 'm@example.com',
      before: 0,
    };
    const id = await openAccount(server, asked);
    expect(await openAccount(server, asked)).toBe(id);
    expect(stripe.accounts.get(id)!.about).toMatchObject({
      contact_email: 'm@example.com',
      display_name: 'Harbor Homes',
      dashboard: 'full',
      identity: { country: 'us' },
      defaults: { responsibilities: { fees_collector: 'stripe', losses_collector: 'stripe' } },
      metadata: { organizationId: 'org-1' },
    });
    // With another name it is another request, and so is the next account after one that is gone.
    expect(await openAccount(server, { ...asked, name: 'Harbor Rentals' })).not.toBe(id);
    expect(await openAccount(server, { ...asked, before: 1 })).not.toBe(id);
  });

  it('says what it can take, and what Stripe waits for', async () => {
    const { accountId, account } = await landlord();
    const read = () => readAccount(server, accountId);
    expect(await read()).toEqual({
      cards: 'active',
      bank: 'active',
      needsDetails: false,
      detailsDue: null,
    });
    account.needs = [{ from: 'user', when: 'eventually_due' }];
    account.due = '2027-06-01T00:00:00Z';
    // What Stripe only wants some day is nothing to do now.
    expect(await read()).toMatchObject({ needsDetails: false, detailsDue: null });
    account.needs = [{ from: 'stripe', when: 'currently_due' }];
    expect(await read()).toMatchObject({ needsDetails: false, detailsDue: null });
    account.needs.push({ from: 'user', when: 'past_due' });
    account.bank = 'restricted';
    expect(await read()).toEqual({
      cards: 'active',
      bank: 'restricted',
      needsDetails: true,
      detailsDue: new Date('2027-06-01T00:00:00Z'),
    });

    account.closed = true;
    expect(await read()).toBeNull();
    Object.assign(account, { closed: false, connected: false });
    expect(await read()).toBeNull();
    // No answer is no news.
    stripe.state.away = true;
    await expect(read()).rejects.toSatisfy(isAway);
  });

  it('has a page at Stripe for the details, which leads back', async () => {
    const { accountId } = await landlord();
    const page = new URL(
      await detailsPage(server, accountId, { again: `${origin()}/a`, done: `${origin()}/b` }),
    );
    expect(page.pathname).toBe(`/details/${accountId}`);
    expect(page.searchParams.get('back')).toBe(`${origin()}/b`);
  });
});

describe('what a tenant pays with', () => {
  it('is added on Stripe’s page, and belongs to who opened it', async () => {
    const { provider, add, accountId, account } = await landlord();
    const { page, back, id, added } = await add('visa');
    expect(new URL(page).pathname).toBe(`/checkout/${accountId}/${id}`);
    expect(back).toBe(`${origin()}${addedPath(id, '/pay?now=1')}`);
    expect(added).toEqual({
      token: expect.stringMatching(/^pm_/),
      customer: expect.stringMatching(/^cus_/),
      type: 'card',
      last4: '4242',
      brand: 'Visa',
      funding: 'credit',
      setupId: null,
      confirmUrl: null,
    });
    expect((await add('bank')).added).toMatchObject({
      type: 'ach',
      last4: '6789',
      brand: 'Test Bank',
      funding: null,
    });
    // Somebody else with the same link gets nothing, and neither does another landlord.
    for (const other of [
      { ...alex, tenantId: 'sam' },
      { ...alex, organizationId: 'org-2' },
    ])
      expect(await provider.addedMethod({ id, payer: other })).toBeNull();
    const other = await landlord();
    expect(await other.provider.addedMethod({ id, payer: alex })).toBeNull();
    expect(await provider.addedMethod({ id: 'cs_test_0', payer: alex })).toBeNull();

    // They stay the same person there, unless the landlord removed them.
    const again = await add('empty', alex, added!.customer);
    expect(again.added!.customer).toBe(added!.customer);
    account.customers.delete(added!.customer!);
    expect((await add('visa', alex, added!.customer)).added!.customer).not.toBe(added!.customer);
    // Left without choosing anything.
    const left = await provider.addMethod({
      payer: alex,
      customer: null,
      type: 'card',
      back: '/pay',
      origin,
    });
    expect(await provider.addedMethod({ id: stripe.pageOf(left).id, payer: alex })).toBeNull();
  });

  it('waits to be confirmed where a bank can’t say at once whose account it is', async () => {
    const { provider, add, accountId, account } = await landlord();
    const { setupId, confirmUrl, ...about } = (await add('slow')).added!;
    expect(about).toMatchObject({ type: 'ach', last4: '1116' });
    expect(confirmUrl).toBe(`${stripe.url}/deposits/${accountId}/${setupId}`);
    const how = () => provider.confirmedMethod({ setupId: setupId! });
    expect(await how()).toBe('waits');
    await stripe.confirmDeposits(accountId, setupId!);
    expect(await how()).toBe('yes');
    // Too many wrong tries, or ten days without one.
    account.setups.get(setupId!)!.status = 'requires_payment_method';
    expect(await how()).toBe('no');
    expect(await provider.confirmedMethod({ setupId: 'seti_0' })).toBe('no');
  });

  it('is gone there once it is removed here', async () => {
    const { provider, add, account } = await landlord();
    const { token } = (await add('visa')).added!;
    await provider.removeMethod({ token });
    expect(account.methods.get(token)!.customer).toBeNull();
    // Twice, or something that Stripe never had, is no trouble. No answer is.
    await provider.removeMethod({ token });
    await provider.removeMethod({ token: 'pm_0' });
    stripe.state.away = true;
    await expect(provider.removeMethod({ token })).rejects.toSatisfy(isAway);
  });
});

describe('a payment', () => {
  it('goes into the landlord’s account, and says what it is for', async () => {
    const { pay, accountId, account } = await landlord();
    const { asked, answer } = await pay('visa');
    expect(answer).toEqual({ id: expect.stringMatching(/^pi_/), status: 'succeeded' });
    expect(account.intents.get(answer.id!)).toMatchObject({
      amount: 185_000,
      description: 'Maple Court · Unit 3A',
      customer: asked.method.customer,
      metadata: { organizationId: 'org', paymentId: 'payment-1' },
    });
    const last = () => stripe.asked.at(-1)!;
    expect(last()).toMatchObject({ what: 'POST /v1/payment_intents', account: accountId });
    expect(last().params).toMatchObject({ error_on_requires_action: 'true', currency: 'usd' });
    expect(last().params).not.toHaveProperty('off_session');
    // Money from a bank is on its way for days.
    expect((await pay('bank', { present: false })).answer.status).toBe('pending');
    expect(last().params).toMatchObject({ off_session: 'true' });
    expect(last().params).not.toHaveProperty('error_on_requires_action');
  });

  it('is taken once, however often it is asked for', async () => {
    const { provider, pay, account } = await landlord();
    const { asked, answer } = await pay('visa', { key: 'rent-december' });
    expect(await provider.charge(asked)).toEqual(answer);
    expect(account.intents.size).toBe(1);
    // The answer gets lost, and the library asks again by itself.
    stripe.state.losing = 1;
    const next = { ...asked, key: 'rent-january', paymentId: 'payment-2' };
    expect(await provider.charge(next)).toMatchObject({ status: 'succeeded' });
    expect(account.intents.size).toBe(2);
    // Lost both times, nobody knows. Asked again, it is the same payment.
    stripe.state.losing = 2;
    const third = { ...asked, key: 'rent-february', paymentId: 'payment-3' };
    await expect(provider.charge(third)).rejects.toSatisfy((error) => !isRefused(error));
    expect(account.intents.size).toBe(3);
    expect(await provider.charge(third)).toMatchObject({ status: 'succeeded' });
    expect(account.intents.size).toBe(3);
    // Another amount with the same key is a mistake, and no answer to the first request.
    await expect(
      provider.charge({ ...third, money: { amountCents: 1, currency: 'usd' } }),
    ).rejects.toSatisfy((error) => !isRefused(error));
  });

  it('says why it was refused', async () => {
    const { pay, provider, account } = await landlord();
    const failure = async (choice: Choice) => {
      const { answer } = await pay(choice);
      return [answer.id !== null, answer.status === 'failed' && answer.failure];
    };
    expect(await failure('declined')).toEqual([true, 'declined']);
    expect(await failure('empty')).toEqual([true, 'money']);
    expect(await failure('asks')).toEqual([true, 'unconfirmed']);
    // What Stripe doesn't even begin with never reached the bank.
    const { asked } = await pay('visa');
    await provider.removeMethod({ token: asked.method.token });
    expect(await provider.charge({ ...asked, key: 'again' })).toEqual({
      id: null,
      status: 'failed',
      failure: 'unsent',
    });
    expect(
      await provider.charge({ ...asked, method: { ...asked.method, token: 'pm_0' }, key: 'gone' }),
    ).toMatchObject({ id: null, failure: 'unusable' });
    account.connected = false;
    // The landlord disconnected the app: whether an earlier request went through is still open.
    await expect(provider.charge({ ...asked, key: 'later' })).rejects.toThrow('access');
  });

  it('is found by its id in the app, however many there are since', async () => {
    const { pay, provider } = await landlord();
    const { asked, answer } = await pay('visa', { paymentId: 'lost' });
    const { customer } = asked.method;
    clock = new Date(NOW.getTime() + 2 * HOUR);
    for (let count = 0; count < 101; count++)
      await provider.charge({ ...asked, key: `later-${count}`, paymentId: `later-${count}` });
    const find = (paymentId: string, askedAt = NOW) =>
      provider.findPayment({ paymentId, customer, askedAt });
    expect(await find('lost')).toEqual(answer);
    expect(await find('never-sent')).toBeNull();
    expect(await find('lost', new Date(NOW.getTime() + 2 * HOUR))).toBeNull();
    expect(await provider.findPayment({ paymentId: 'lost', customer: null, askedAt: NOW })).toEqual(
      answer,
    );
  });

  it('says how it stands by now', async () => {
    const { pay, provider, accountId } = await landlord();
    const how = (id: string) => provider.paymentStatus({ id, takenAt: NOW, now: NOW });
    const back = { refundedCents: 0, feeCents: 0, taken: false };
    const card = (await pay('visa')).answer.id!;
    expect(await how(card)).toEqual({ id: card, status: 'succeeded', back });
    const bank = (await pay('bank')).answer.id!;
    expect(await how(bank)).toEqual({ id: bank, status: 'pending' });
    await stripe.settle(accountId, bank);
    expect(await how(bank)).toEqual({ id: bank, status: 'succeeded', back });
    for (const [code, failure] of [
      ['insufficient_funds', 'money'],
      ['account_closed', 'closed'],
      ['debit_not_authorized', 'stopped'],
      ['payment_method_bank_account_blocked', 'unusable'],
      ['something_new', 'declined'],
    ]) {
      const { id } = (await pay('bank')).answer;
      await stripe.settle(accountId, id!, code);
      expect(await how(id!)).toEqual({ id, status: 'failed', failure });
    }
    expect(await how('pi_0')).toBeNull();
    expect(answerOf({ id: 'pi_1', status: 'canceled', last_payment_error: null })).toEqual({
      id: 'pi_1',
      status: 'failed',
      failure: 'unsent',
    });
  });
});

describe('money that goes back', () => {
  it('is counted in all, with what the bank took', async () => {
    const { pay, provider, accountId } = await landlord();
    const { id } = (await pay('visa')).answer;
    const back = async () =>
      (await provider.paymentStatus({ id: id!, takenAt: NOW, now: NOW }))!.back;
    const refund = (amountCents: number, key: string, feeCents = 0) =>
      provider.refund({ chargeId: id!, amountCents, feeCents, key });
    const none = { feeCents: 0, taken: false };
    const first = await refund(50_000, 'refund-1');
    expect(first).toEqual({ id: expect.stringMatching(/^re_/), status: 'succeeded' });
    expect(await refund(50_000, 'refund-1')).toEqual(first);
    expect(await back()).toEqual({ refundedCents: 50_000, ...none });
    // Somebody does it in Stripe's own dashboard.
    const { id: second } = await stripe.refund(accountId, id!, 20_000);
    expect(await back()).toEqual({ refundedCents: 70_000, ...none });
    await stripe.refundFails(accountId, second);
    expect(await back()).toEqual({ refundedCents: 50_000, ...none });
    // More than there is left of it.
    expect(await refund(140_000, 'refund-2')).toEqual({ id: null, status: 'failed' });

    const { id: dispute } = await stripe.dispute(accountId, id!, { amount: 135_000 });
    expect(await back()).toEqual({ refundedCents: 50_000, feeCents: 0, taken: true });
    expect(await refund(1_000, 'refund-3')).toEqual({ id: null, status: 'failed' });
    await stripe.winDispute(accountId, dispute);
    expect(await back()).toEqual({ refundedCents: 50_000, ...none });
  });

  it('says how much of it is the card’s fee', async () => {
    const { pay, provider, accountId } = await landlord();
    const { id } = (await pay('visa')).answer;
    const back = async () =>
      (await provider.paymentStatus({ id: id!, takenAt: NOW, now: NOW }))!.back;
    const refund = (amountCents: number, feeCents: number) =>
      provider.refund({ chargeId: id!, amountCents, feeCents, key: `refund-${amountCents}` });
    await refund(51_450, 1_450);
    expect(await back()).toEqual({ refundedCents: 51_450, feeCents: 1_450, taken: false });
    const { id: second } = await refund(10_290, 290);
    expect(await back()).toEqual({ refundedCents: 61_740, feeCents: 1_740, taken: false });
    await stripe.refundFails(accountId, second!);
    expect(await back()).toEqual({ refundedCents: 51_450, feeCents: 1_450, taken: false });
  });

  it('is not yet gone while a bank only asks, and a part of it stays the landlord’s', () => {
    const gone = (amount: number, ...moved: number[][]) =>
      backOf(
        amount,
        [],
        moved.map((all) => ({
          balance_transactions: all.map((cents) => ({ amount: cents })) as never,
        })),
      );
    const says = (refundedCents: number, taken = false) => ({ refundedCents, feeCents: 0, taken });
    expect(gone(1000)).toEqual(says(0));
    expect(gone(1000, [])).toEqual(says(0));
    expect(gone(1000, [-400])).toEqual(says(400));
    expect(gone(1000, [-1000])).toEqual(says(0, true));
    expect(gone(1000, [-1000, 1000])).toEqual(says(0));
    // The second time, the bank takes the rest.
    expect(gone(1000, [-400], [-600])).toEqual(says(0, true));
  });

  it('waits at a bank, and counts as gone meanwhile', async () => {
    const { pay, provider, accountId } = await landlord();
    const { id } = (await pay('bank')).answer;
    const refund = (key: string) =>
      provider.refund({ chargeId: id!, amountCents: 185_000, feeCents: 0, key });
    expect(await refund('too-early')).toMatchObject({ status: 'failed' });
    await stripe.settle(accountId, id!);
    expect(await refund('all')).toMatchObject({ status: 'pending' });
    expect(await provider.paymentStatus({ id: id!, takenAt: NOW, now: NOW })).toMatchObject({
      back: { refundedCents: 185_000, taken: false },
    });
    stripe.state.away = true;
    await expect(refund('all')).rejects.toSatisfy(isAway);
  });
});

describe('reports', () => {
  const url = 'https://rent.example.com/api/webhooks/stripe';

  it('are asked for once for each address, and again after an update', async () => {
    const { endpoints } = stripe;
    expect(await reportTo(server, url)).toBe(stripe.env.STRIPE_WEBHOOK_SECRET);
    const first = {
      url,
      // Not what happens in the account of this server's own.
      connect: true,
      api_version: API_VERSION,
      enabled_events: REPORTS,
      status: 'enabled',
    };
    expect(endpoints).toMatchObject([first]);
    Object.assign(endpoints[0], { enabled_events: ['charge.refunded'], status: 'disabled' });
    expect(await reportTo(server, url)).toBeNull();
    expect(endpoints).toMatchObject([first]);
    // Another address of theirs is left alone, and so is one that somebody else made.
    const second = url.replace('rent', 'test');
    expect(await reportTo(server, second)).not.toBeNull();
    expect(endpoints.map((one) => one.url)).toEqual([url, second]);
    endpoints[0].metadata = {};
    await expect(reportTo(server, url)).rejects.toThrow(endpoints[0].id);
    expect(endpoints).toHaveLength(2);
  });

  it('are those that the app does something with', () => {
    const file = readFileSync('src/lib/payments/reports.ts', 'utf8');
    const used = [...file.matchAll(/case '([\w.]+)':/g)].map(([, type]) => type);
    expect([...REPORTS].sort()).toEqual(used.sort());
  });
});
