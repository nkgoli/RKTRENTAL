import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  askAboutAccounts,
  loseAccount,
  onlineDetailsPage,
  onlinePayments,
  onlineStep,
  setUpOnline,
  stopOnline,
} from '@/lib/payments/accounts';
import { providerBehind, providerOf } from '@/lib/payments/provider';
import { startStripe, type StripeStandIn } from '../support/stripe';
import { connected } from './stripe-landlord';

const NOW = new Date('2026-12-24T15:00:00.000Z');
const later = (seconds: number) => new Date(NOW.getTime() + seconds * 1000);
const DAY = 86_400;
const back = { again: 'https://rent.example.com/again', done: 'https://rent.example.com/done' };

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')(
  'a landlord’s own account at Stripe (PostgreSQL)',
  () => {
    const client = new PrismaClient();
    const made: string[] = [];
    let stripe: StripeStandIn;
    beforeAll(async () => {
      stripe = await startStripe({ now: () => NOW });
    });
    beforeEach(() => {
      stripe.state.away = false;
      connected(stripe);
    });
    afterEach(() => vi.unstubAllEnvs());
    afterAll(async () => {
      await client.organization.deleteMany({ where: { id: { in: made } } });
      await client.$disconnect();
      await stripe.close();
    });

    async function landlord() {
      const organizationId = `stripe-${randomUUID()}`;
      made.push(organizationId);
      await client.organization.create({ data: { id: organizationId, name: 'Harbor Homes' } });
      const who = { organizationId, email: 'morgan@example.com' };
      const setUp = (now = NOW) => setUpOnline(who, { client, now });
      const rows = () =>
        client.paymentAccount.findMany({
          where: { organizationId },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        });
      const how = (now = NOW) => onlinePayments(organizationId, { client, now });
      const step = () => onlineStep(organizationId, { client });
      const provider = async () => {
        const one = await providerOf(organizationId, { client });
        return one && [one.name, one.accountId, [...one.takes]];
      };
      const page = () => onlineDetailsPage(organizationId, back, { client });
      const stop = (now = NOW) => stopOnline(organizationId, { client, now });
      return { organizationId, setUp, rows, how, step, provider, page, stop };
    }
    const TESTS = ['mock', null, ['ach', 'card']];
    const nothing = { takes: [], needsDetails: false, detailsDue: null };

    it('needs a server that is connected to Stripe', async () => {
      const { setUp, rows, how, step, provider, page, stop } = await landlord();
      vi.stubEnv('STRIPE_SECRET_KEY', '');
      expect(await how()).toEqual({ ...nothing, state: 'demo', test: true });
      expect(await provider()).toEqual(TESTS);
      expect(await setUp()).toBe(false);
      await stop();
      await askAboutAccounts({ client, now: NOW });
      expect([await step(), await page(), await rows()]).toEqual([null, null, []]);
      vi.stubEnv('ROCKETRENTAL_SANDBOX', 'false');
      expect(await how()).toEqual({ ...nothing, state: 'none', test: false });
      expect(await provider()).toBeNull();
    });

    it('is opened once, and takes payments once Stripe knows who they are', async () => {
      const { setUp, rows, how, step, provider, page } = await landlord();
      expect(await how()).toEqual({ ...nothing, state: 'new', test: true });
      expect([await step(), await page()]).toEqual([{ step: 'new', due: null }, null]);
      expect(await provider()).toEqual(TESTS);
      // Two people press at once.
      expect(await Promise.all([setUp(), setUp()])).toEqual([true, true]);
      const [{ accountId, live }, ...more] = await rows();
      expect([live, more]).toEqual([false, []]);
      expect(stripe.accounts.get(accountId)!.about).toMatchObject({
        display_name: 'Harbor Homes',
        contact_email: 'morgan@example.com',
      });

      expect(await how()).toEqual({ ...nothing, state: 'details', test: true, needsDetails: true });
      expect(await step()).toEqual({ step: 'details', due: null });
      // Until then, a demo goes on with its test payments.
      expect(await provider()).toEqual(TESTS);
      expect(await page()).toContain(`/details/${accountId}`);
      expect(await page()).toContain(encodeURIComponent(back.done));

      const account = stripe.accounts.get(accountId)!;
      account.needs = [{ from: 'stripe', when: 'currently_due' }];
      // Asked just now, Stripe isn't asked again.
      expect((await how(later(5))).state).toBe('details');
      expect((await how(later(20))).state).toBe('review');
      expect(await step()).toEqual({ step: 'done', due: null });
      await stripe.finishDetails(accountId);
      expect(await how(later(40))).toEqual({
        state: 'on',
        test: true,
        takes: ['ach', 'card'],
        needsDetails: false,
        detailsDue: null,
      });
      expect(await provider()).toEqual(['stripe', accountId, ['ach', 'card']]);
      expect(await rows()).toMatchObject([{ readyAt: later(40), checkedAt: later(40) }]);
      // Now that it works, nobody waits for Stripe any more.
      const before = stripe.asked.length;
      expect((await how(later(DAY))).state).toBe('on');
      expect(stripe.asked).toHaveLength(before);
    });

    it('is asked for more while it works, and takes only what it still can', async () => {
      const { organizationId, setUp, rows, how, step, provider } = await landlord();
      await setUp();
      const [{ accountId }] = await rows();
      const account = stripe.accounts.get(accountId)!;
      await stripe.finishDetails(accountId);
      await how(later(20));
      const round = (now: Date) => askAboutAccounts({ client, now, organizationId });

      Object.assign(account, {
        needs: [{ from: 'user', when: 'currently_due' }],
        due: '2027-01-15T12:00:00Z',
        bank: 'restricted',
      });
      // Nothing has been heard of it. Once a day, it is asked.
      await round(later(DAY));
      expect(await how(later(DAY))).toMatchObject({ state: 'on', needsDetails: false });
      await round(later(DAY + 20));
      expect(await how(later(DAY + 21))).toEqual({
        state: 'on',
        test: true,
        takes: ['card'],
        needsDetails: true,
        detailsDue: new Date('2027-01-15T12:00:00Z'),
      });
      expect(await step()).toEqual({ step: 'details', due: '2027-01-15' });
      expect(await provider()).toEqual(['stripe', accountId, ['card']]);

      // It can't take anything any more: nobody pays with test money instead.
      account.cards = 'restricted';
      expect(await how(later(DAY + 60))).toMatchObject({ state: 'details', takes: [] });
      expect(await provider()).toBeNull();
      Object.assign(account, { cards: 'rejected', bank: 'unsupported', needs: [], due: null });
      expect((await how(later(DAY + 90))).state).toBe('refused');
      expect(await step()).toEqual({ step: 'done', due: null });
    });

    it('is switched off and on again by the landlord', async () => {
      const { organizationId, setUp, rows, how, provider, page, stop } = await landlord();
      await setUp();
      const [{ accountId }] = await rows();
      await stripe.finishDetails(accountId);
      await how(later(20));
      await stop(later(30));
      expect((await how(later(40))).state).toBe('off');
      expect([await provider(), await page()]).toEqual([null, null]);
      // What was paid there before can still be asked about, and given back.
      const place = { provider: 'stripe', accountId };
      expect(await providerBehind(organizationId, place, { client })).toMatchObject({ accountId });
      expect(await providerBehind(`${organizationId}-2`, place, { client })).toBeNull();

      // Meanwhile, Stripe wants to know something.
      stripe.accounts.get(accountId)!.needs = [{ from: 'user', when: 'past_due' }];
      await setUp(later(60));
      expect(await rows()).toMatchObject([{ accountId, stoppedAt: null, needsDetails: true }]);
      expect(await provider()).toEqual(['stripe', accountId, ['ach', 'card']]);
      expect((await how(later(61))).state).toBe('on');
    });

    it('makes room for another one once it is gone', async () => {
      const { organizationId, setUp, rows, how, provider, stop } = await landlord();
      await setUp();
      const [first] = await rows();
      await stripe.finishDetails(first.accountId);
      await how(later(20));
      // They disconnect the app in Stripe's dashboard.
      stripe.accounts.get(first.accountId)!.connected = false;
      await loseAccount(first.accountId, { client, now: later(30) });
      expect(await how(later(31))).toEqual({ ...nothing, state: 'new', test: true });
      expect(await provider()).toBeNull();
      const place = { provider: 'stripe', accountId: first.accountId };
      expect(await providerBehind(organizationId, place, { client })).toBeNull();

      await setUp(later(40));
      const [, second] = await rows();
      expect(second.accountId).not.toBe(first.accountId);
      // Nobody told the app that this one is closed. It finds out when it is switched on again.
      await stop(later(50));
      stripe.accounts.get(second.accountId)!.closed = true;
      await setUp(later(60));
      const all = await rows();
      expect(all.map(({ goneAt, stoppedAt }) => [goneAt, stoppedAt])).toEqual([
        [later(30), later(30)],
        [later(60), later(50)],
        [null, null],
      ]);
      expect((await how(later(61))).state).toBe('details');
    });

    it('isn’t lost only because Stripe is away', async () => {
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      const all = [await landlord(), await landlord(), await landlord(), await landlord()];
      for (const { setUp } of all) await setUp();
      stripe.state.away = true;
      expect((await all[0].how(later(20))).state).toBe('details');
      expect(errors).toHaveBeenCalledOnce();
      await expect(all[0].page()).rejects.toThrow();
      const other = await landlord();
      await expect(other.setUp()).rejects.toThrow();
      expect(await other.rows()).toEqual([]);

      // Nobody else is asked about after three of them.
      errors.mockClear();
      await askAboutAccounts({ client, now: later(30) });
      expect(errors).toHaveBeenCalledTimes(3);
      errors.mockRestore();
      // A single landlord's own round asks only about theirs.
      stripe.state.away = false;
      stripe.asked.length = 0;
      await askAboutAccounts({ client, now: later(30), organizationId: all[1].organizationId });
      const [{ accountId }] = await all[1].rows();
      expect(stripe.asked.map(({ what }) => what)).toEqual([`GET /v2/core/accounts/${accountId}`]);
    });

    it('for tests never takes real money, and the other way round', async () => {
      const { organizationId, setUp, rows, how, provider, page } = await landlord();
      await setUp();
      const [{ accountId }] = await rows();
      await stripe.finishDetails(accountId);
      await how(later(20));
      vi.stubEnv('ROCKETRENTAL_SANDBOX', 'false');
      vi.stubEnv('STRIPE_SECRET_KEY', 'sk_live_none');
      expect(await how(later(30))).toEqual({ ...nothing, state: 'new', test: false });
      expect([await provider(), await page()]).toEqual([null, null]);
      const place = { provider: 'stripe', accountId };
      expect(await providerBehind(organizationId, place, { client })).toBeNull();
    });
  },
);
