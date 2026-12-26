import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { takeAutopay } from '@/lib/autopay/take';
import { refundPayment } from '@/lib/ledger';
import { askAboutPayments } from '@/lib/ledger/unanswered';
import { askAboutMethods, savedMethods, unconfirmedMethods } from '@/lib/payments/methods';
import { providerOf } from '@/lib/payments/provider';
import { StripePaymentsProvider } from '@/lib/providers/stripe/payments';
import { loadTenantPayView, payRent } from '@/lib/tenant-pay';
import { startStripe, type StripeStandIn } from '../support/stripe';
import { d } from './landlord';
import { connected, stripeLandlord } from './stripe-landlord';
import { notesOn } from './notes';

/** January's rent isn't offered yet five days later. */
const NOW = new Date('2026-12-05T15:00:00.000Z');
const later = (days: number) => new Date(NOW.getTime() + days * 86_400_000);
const RENT = 185_000;
const FEE = 5_365;

/** Rent that is paid through Stripe, and what Stripe has to say about it later. */
describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('rent through Stripe (PostgreSQL)', () => {
  const client = new PrismaClient();
  let stripe: StripeStandIn;
  let harbor: Awaited<ReturnType<typeof stripeLandlord>>;
  let clock = NOW;
  beforeAll(async () => {
    stripe = await startStripe({ now: () => clock });
    connected(stripe);
    harbor = await stripeLandlord(client, stripe, NOW);
  });
  beforeEach(() => {
    clock = NOW;
    connected(stripe);
    stripe.events.length = 0;
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });
  afterAll(async () => {
    await client.organization.delete({ where: { id: harbor.organizationId } });
    await client.$disconnect();
    await stripe.close();
  });

  /** Somebody who owes December, and what the ledger says about that. */
  async function renter() {
    const { organizationId, accountId } = harbor;
    const one = await harbor.renter();
    const { leaseId, who } = one;
    const pay = async (paymentMethodId: string, amountCents = RENT) =>
      payRent({ ...who, leaseId, amountCents, paymentMethodId }, { client, now: NOW });
    const row = (paymentId: string) =>
      client.payment.findUniqueOrThrow({ where: { id: paymentId } });
    /** The payment first, and then what went back of it in parts. */
    const rows = async (paymentId: string) => {
      const parts = await client.payment.findMany({
        where: { providerReference: { startsWith: `refund:${paymentId}:` } },
        orderBy: { amount: 'desc' },
      });
      return [await row(paymentId), ...parts].map(({ amount, status }) => [
        Math.round(Number(amount) * 100),
        status,
      ]);
    };
    /** What the card cost on top of what is left of a payment, and of each part that went back. */
    const fees = async (paymentId: string) => {
      const parts = await client.payment.findMany({
        where: { leaseId, providerReference: { startsWith: `refund:${paymentId}:` } },
        orderBy: { amount: 'desc' },
      });
      return [await row(paymentId), ...parts].map(({ cardFee }) =>
        Math.round(Number(cardFee) * 100),
      );
    };
    const refund = (
      paymentId: string,
      amountCents?: number,
      idempotencyKey: string = randomUUID(),
    ) =>
      refundPayment(
        { organizationId, paymentId, amountCents, idempotencyKey },
        { client, now: NOW },
      );
    /** What the Pay page asks for: December's rent, or January's once that is paid. */
    const owes = async (now = NOW) => {
      const { amountDue } = (await loadTenantPayView(organizationId, who.tenantId, now, client))!;
      const { totalDueCents, dueDate } = amountDue;
      return dueDate?.toISOString().startsWith('2027-01') ? 'nothing for December' : totalDueCents;
    };
    const methods = async () =>
      (await savedMethods(who, await providerOf(organizationId, { client }), client)).map(
        ({ last4 }) => last4,
      );
    const method = (id: string) => client.paymentMethod.findUniqueOrThrow({ where: { id } });
    const notes = async () => (await notesOn(client, { leaseId })).map(({ message }) => message);
    /** Paid with a card, and arrived. */
    const paid = async (amountCents = RENT) => {
      const { id } = await one.add('visa');
      const { paymentId } = await pay(id, amountCents);
      await harbor.hear();
      return { paymentId, intentId: (await row(paymentId)).providerReference!, methodId: id };
    };
    /** Paid from a bank account, and arrived some days later. */
    const paidByBank = async () => {
      const { id } = await one.add('bank');
      const { paymentId } = await pay(id);
      const intentId = (await row(paymentId)).providerReference!;
      await stripe.settle(accountId, intentId);
      await harbor.hear(undefined, later(4));
      return { paymentId, intentId, methodId: id };
    };
    return { ...one, pay, row, rows, fees, refund, owes, methods, method, notes, paid, paidByBank };
  }

  it('is there at once by card, and after some days from a bank', async () => {
    const alex = await renter();
    const card = await alex.add('visa');
    expect(await alex.pay(card.id)).toMatchObject({
      status: 'SUCCEEDED',
      answered: true,
      feeCents: FEE,
      chargedCents: RENT + FEE,
    });
    expect([...harbor.account.intents.values()].at(-1)).toMatchObject({ amount: RENT + FEE });

    const sam = await renter();
    const bank = await sam.add('bank');
    const { paymentId, status } = await sam.pay(bank.id);
    expect(status).toBe('PENDING');
    const { providerReference } = await sam.row(paymentId);
    expect(await harbor.hear()).toEqual([true]);
    expect((await sam.row(paymentId)).status).toBe('PENDING');
    const news = await stripe.settle(harbor.accountId, providerReference!);
    // Reported twice, it is still one payment.
    expect(await harbor.hear([news, news], later(4))).toEqual([true, true]);
    expect(await sam.row(paymentId)).toMatchObject({ status: 'SUCCEEDED', paidAt: later(4) });
    expect(await sam.owes(later(5))).toBe('nothing for December');
  });

  it('is only heard of from the landlord’s own account', async () => {
    const alex = await renter();
    const { id } = await alex.add('bank');
    const { paymentId } = await alex.pay(id);
    const { providerReference } = await alex.row(paymentId);
    const news = await stripe.settle(harbor.accountId, providerReference!);
    stripe.events.length = 0;
    const elm = await stripeLandlord(client, stripe, NOW);
    try {
      for (const other of [
        { account: elm.accountId },
        { account: 'acct_0' },
        { account: undefined },
        { livemode: true },
      ])
        expect(await harbor.hear([Object.assign({}, news, other)])).toEqual([false]);
      expect((await alex.row(paymentId)).status).toBe('PENDING');
      // What else happens in the account is none of the app's business.
      const { report } = stripe;
      expect(
        await harbor.hear([
          await report('payment_intent.succeeded', harbor.account, { id: 'pi_0', metadata: {} }),
          await report('charge.refunded', harbor.account, { payment_intent: null }),
          await report('customer.created', harbor.account, { id: 'cus_0' }),
          await report('payment_method.detached', harbor.account, { id: 'pm_0' }),
        ]),
      ).toEqual([false, false, false, false]);
      expect(await harbor.hear([news])).toEqual([true]);
    } finally {
      await client.organization.delete({ where: { id: elm.organizationId } });
    }
  });

  it('counts once when the report is faster than the answer, or the answer gets lost', async () => {
    const alex = await renter();
    const card = await alex.add('visa');
    const { charge } = StripePaymentsProvider.prototype;
    vi.spyOn(StripePaymentsProvider.prototype, 'charge').mockImplementationOnce(async function (
      this: StripePaymentsProvider,
      input,
    ) {
      const answer = await charge.call(this, input);
      expect(await harbor.hear()).toEqual([true]);
      return answer;
    });
    expect(await alex.pay(card.id)).toMatchObject({ status: 'SUCCEEDED', answered: true });

    const sam = await renter();
    const theirs = await sam.add('visa');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const before = harbor.account.intents.size;
    // Both tries of the library.
    stripe.state.losing = 2;
    expect(await sam.pay(theirs.id)).toMatchObject({ status: 'PENDING', answered: false });
    expect(await sam.owes()).toBe(0);
    expect(await harbor.hear()).toEqual([true]);
    expect(await sam.pay(theirs.id)).toMatchObject({ status: 'SUCCEEDED', duplicate: true });
    expect(harbor.account.intents.size).toBe(before + 1);

    // Without any report, the round finds out.
    const kim = await renter();
    const last = await kim.add('visa');
    stripe.state.losing = 2;
    const { paymentId } = await kim.pay(last.id);
    stripe.events.length = 0;
    const { organizationId } = harbor;
    expect(await askAboutPayments({ client, now: later(2), organizationId })).toBe(1);
    expect(await kim.row(paymentId)).toMatchObject({ status: 'SUCCEEDED' });
    expect(harbor.account.intents.size).toBe(before + 2);
  });

  it('is open again when it fails, and everybody sees why', async () => {
    const alex = await renter();
    const card = await alex.add('empty');
    await expect(alex.pay(card.id)).rejects.toMatchObject({ failure: 'money' });
    expect(await harbor.hear()).toEqual([true]);
    const bank = await alex.add('bank');
    const { paymentId } = await alex.pay(bank.id);
    const { providerReference } = await alex.row(paymentId);
    await stripe.settle(harbor.accountId, providerReference!, 'account_closed');
    await harbor.hear(undefined, later(3));
    expect(await alex.row(paymentId)).toMatchObject({ status: 'FAILED', failure: 'closed' });
    expect(await alex.owes()).toBe(RENT);
    // The card can be tried again, the closed account can't.
    expect(await alex.methods()).toEqual(['9995']);
  });

  it('can be taken back by the bank weeks later, and come back again', async () => {
    const alex = await renter();
    const { paymentId, intentId, methodId } = await alex.paidByBank();
    // At first, the bank only asks.
    await stripe.dispute(harbor.accountId, intentId, { asks: true });
    await harbor.hear(undefined, later(20));
    expect((await alex.row(paymentId)).status).toBe('SUCCEEDED');
    const { id: dispute } = await stripe.dispute(harbor.accountId, intentId);
    await harbor.hear(undefined, later(25));
    expect(await alex.row(paymentId)).toMatchObject({ status: 'FAILED', failure: 'returned' });
    expect(await alex.owes(later(5))).toBe(RENT);
    // That account is closed to the landlord from now on.
    expect(await alex.method(methodId)).toMatchObject({ problem: 'returned' });

    await stripe.winDispute(harbor.accountId, dispute);
    await harbor.hear(undefined, later(60));
    expect(await alex.row(paymentId)).toMatchObject({
      status: 'SUCCEEDED',
      failure: null,
      // It came in when it came in.
      paidAt: later(4),
    });
    expect(await alex.owes(later(5))).toBe('nothing for December');

    // Whoever disputes a card payment can still pay with the card.
    const sam = await renter();
    const card = await sam.paid();
    await stripe.dispute(harbor.accountId, card.intentId);
    await harbor.hear();
    expect(await sam.row(card.paymentId)).toMatchObject({ status: 'FAILED', failure: 'returned' });
    expect(await sam.methods()).toEqual(['4242']);
  });

  it('is given back in the app, in parts or all of it, and the report of that is no news', async () => {
    const alex = await renter();
    const { paymentId, intentId } = await alex.paid();
    expect(await alex.refund(paymentId, 50_000, 'part')).toEqual({
      refundedCents: 50_000,
      duplicate: false,
    });
    expect(await alex.refund(paymentId, 50_000, 'part')).toMatchObject({ duplicate: true });
    const parts = [
      [RENT - 50_000, 'SUCCEEDED'],
      [50_000, 'REFUNDED'],
    ];
    expect(await harbor.hear()).toEqual([true]);
    expect(await alex.rows(paymentId)).toEqual(parts);
    // As much of the card's fee goes with it.
    expect(await alex.fees(paymentId)).toEqual([FEE - 1_450, 1_450]);
    expect(await alex.owes()).toBe(50_000);
    expect(await alex.refund(paymentId)).toEqual({ refundedCents: 135_000, duplicate: false });
    await harbor.hear();
    expect(await alex.rows(paymentId)).toEqual([[RENT - 50_000, 'REFUNDED'], parts[1]]);
    expect(await alex.fees(paymentId)).toEqual([FEE - 1_450, 1_450]);
    const back = harbor.account.refunds.filter((one) => one.payment_intent === intentId);
    expect(back.map(({ amount }) => amount)).toEqual([51_450, 135_000 + FEE - 1_450]);
    expect(await alex.refund(paymentId)).toMatchObject({ duplicate: true });

    // The last one fails, and then the first one as well.
    const refundFails = async ({ id }: { id: string }) => {
      await stripe.refundFails(harbor.accountId, id);
      await harbor.hear();
    };
    await refundFails(back[1]);
    expect(await alex.rows(paymentId)).toEqual(parts);
    expect(await alex.fees(paymentId)).toEqual([FEE - 1_450, 1_450]);
    await refundFails(back[0]);
    expect(await alex.rows(paymentId)).toEqual([[RENT, 'SUCCEEDED']]);
    expect(await alex.fees(paymentId)).toEqual([FEE]);
    expect(await alex.owes()).toBe('nothing for December');
  });

  it('comes back with its own fee when one of several refunds fails', async () => {
    const alex = await renter();
    const { paymentId, intentId } = await alex.paid();
    for (const cents of [40_000, 20_000, 10_000]) await alex.refund(paymentId, cents);
    expect(await alex.fees(paymentId)).toEqual([FEE - 2_030, 1_160, 580, 290]);
    const [first, second] = harbor.account.refunds.filter((one) => one.payment_intent === intentId);
    await stripe.refundFails(harbor.accountId, first.id);
    await harbor.hear();
    expect(await alex.rows(paymentId)).toEqual([
      [RENT - 30_000, 'SUCCEEDED'],
      [20_000, 'REFUNDED'],
      [10_000, 'REFUNDED'],
    ]);
    expect(await alex.fees(paymentId)).toEqual([FEE - 870, 580, 290]);
    // The landlord gives back a part at Stripe, where nobody says what is the fee. Two fail at once.
    const { id: third } = await stripe.refund(harbor.accountId, intentId, 25_000);
    await harbor.hear();
    expect(await alex.fees(paymentId)).toEqual([FEE - 870, 0, 580, 290]);
    await stripe.refundFails(harbor.accountId, second.id);
    await stripe.refundFails(harbor.accountId, third);
    await harbor.hear(stripe.events.splice(0).slice(-1));
    expect(await alex.rows(paymentId)).toEqual([
      [RENT - 10_000, 'SUCCEEDED'],
      [10_000, 'REFUNDED'],
    ]);
    expect(await alex.fees(paymentId)).toEqual([FEE - 290, 290]);
    expect(await alex.owes()).toBe(10_000);
  });

  it('is given back once when Stripe reports it before the app has written it down', async () => {
    const alex = await renter();
    const { paymentId } = await alex.paid();
    const { refund } = StripePaymentsProvider.prototype;
    let reported: Promise<boolean[]> | undefined;
    vi.spyOn(StripePaymentsProvider.prototype, 'refund').mockImplementation(async function (
      this: StripePaymentsProvider,
      input,
    ) {
      const answer = await refund.call(this, input);
      reported = harbor.hear();
      // The report is at the door by now.
      await vi.waitFor(async () => {
        const [{ waiting }] = await client.$queryRaw<[{ waiting: number }]>`
          SELECT count(*)::int AS "waiting" FROM pg_locks WHERE "locktype" = 'advisory' AND NOT "granted"`;
        expect(waiting).toBeGreaterThan(0);
      });
      return answer;
    });
    expect(await alex.refund(paymentId, 60_000)).toMatchObject({ duplicate: false });
    expect(await reported).toEqual([true]);
    expect(await alex.rows(paymentId)).toEqual([
      [RENT - 60_000, 'SUCCEEDED'],
      [60_000, 'REFUNDED'],
    ]);
  });

  it('is given back in Stripe’s own dashboard as well, and the ledger follows', async () => {
    const alex = await renter();
    const { paymentId, intentId } = await alex.paid();
    const first = await stripe.refund(harbor.accountId, intentId, 30_000);
    await harbor.hear();
    await stripe.refund(harbor.accountId, intentId, 15_000);
    await harbor.hear();
    expect(await alex.rows(paymentId)).toEqual([
      [RENT - 45_000, 'SUCCEEDED'],
      [30_000, 'REFUNDED'],
      [15_000, 'REFUNDED'],
    ]);
    // The tenant's bank couldn't take the first one.
    const failed = await stripe.refundFails(harbor.accountId, first.id);
    await harbor.hear([failed, failed]);
    expect(await alex.rows(paymentId)).toEqual([
      [RENT - 15_000, 'SUCCEEDED'],
      [15_000, 'REFUNDED'],
    ]);
    expect(await alex.notes()).toEqual(['Refund didn’t go through: $300.00']);
    // Now all that is left goes back, and the card's fee with it.
    await stripe.refund(harbor.accountId, intentId);
    await harbor.hear();
    expect(await alex.rows(paymentId)).toEqual([
      [RENT - 15_000, 'REFUNDED'],
      [15_000, 'REFUNDED'],
    ]);
    expect(await alex.owes()).toBe(RENT);
  });

  it('says so when all of it was given back at Stripe already', async () => {
    const alex = await renter();
    const { paymentId, intentId } = await alex.paid();
    const all = await stripe.refund(harbor.accountId, intentId);
    // Nobody has told the app.
    stripe.events.length = 0;
    expect(await alex.refund(paymentId)).toEqual({ refundedCents: 0, duplicate: true });
    expect(await alex.rows(paymentId)).toEqual([[RENT, 'REFUNDED']]);
    // It fails, and the landlord has the money again.
    await stripe.refundFails(harbor.accountId, all.id);
    await harbor.hear();
    expect(await alex.row(paymentId)).toMatchObject({
      status: 'SUCCEEDED',
      refundedAt: null,
      paidAt: NOW,
    });
    expect(await alex.notes()).toEqual(['Refund didn’t go through: $1,850.00']);

    // Stripe refuses for another reason: nothing changes, and the manager hears of it.
    await stripe.dispute(harbor.accountId, intentId, { asks: true });
    await expect(alex.refund(paymentId)).rejects.toThrow('not refunded by the provider');
    expect((await alex.row(paymentId)).status).toBe('SUCCEEDED');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    stripe.state.away = true;
    await expect(alex.refund(paymentId)).rejects.toThrow();
    stripe.state.away = false;
    expect((await alex.row(paymentId)).status).toBe('SUCCEEDED');
  });

  it('goes only from a bank account that the tenant has confirmed', async () => {
    const alex = await renter();
    const { organizationId } = harbor;
    const mine = async () =>
      unconfirmedMethods(alex.who, await providerOf(organizationId, { client }), client);
    const slow = await alex.add('slow');
    expect(slow.confirmUrl).toContain('/deposits/');
    expect(await mine()).toEqual([
      {
        id: slow.id,
        type: 'ach',
        last4: '1116',
        brand: 'Slow Bank',
        funding: null,
        confirmUrl: slow.confirmUrl,
      },
    ]);
    expect(await alex.methods()).toEqual([]);
    await expect(alex.pay(slow.id)).rejects.toMatchObject({ problem: 'method' });
    expect(await askAboutMethods({ organizationId }, { client })).toBe(true);
    expect(await alex.methods()).toEqual([]);

    const { setupId } = await alex.method(slow.id);
    const news = await stripe.confirmDeposits(harbor.accountId, setupId!);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    // Stripe can't be asked just now: it has to report it once more.
    stripe.state.away = true;
    await expect(harbor.hear([news])).rejects.toThrow('could not be checked');
    stripe.state.away = false;
    expect(await harbor.hear([news])).toEqual([true]);
    expect([await alex.methods(), await mine()]).toEqual([['1116'], []]);
    expect(await alex.pay(slow.id)).toMatchObject({ status: 'PENDING' });

    // After ten days, or too many wrong tries, they start again.
    const sam = await renter();
    const late = await sam.add('slow');
    const theirs = harbor.account.setups.get((await sam.method(late.id)).setupId!)!;
    Object.assign(theirs, { status: 'canceled', next_action: null });
    expect(await askAboutMethods(sam.who, { client })).toBe(true);
    expect(await sam.method(late.id)).toMatchObject({ problem: 'unusable' });
  });

  it('goes with what works at Stripe, as Stripe says', async () => {
    const alex = await renter();
    const [visa, bank] = [await alex.add('visa'), await alex.add('bank')];
    const { report } = stripe;
    const { providerToken } = await alex.method(visa.id);
    await client.paymentMethod.update({ where: { id: visa.id }, data: { problem: 'expired' } });
    expect(await alex.methods()).toEqual(['6789']);
    // The bank sent them another card, and Stripe knows what it is.
    const card = harbor.account.methods.get(providerToken)!;
    const before = structuredClone(card);
    card.card = { brand: 'visa', display_brand: 'visa', last4: '7777', funding: 'debit' };
    await harbor.hear([
      await report('payment_method.automatically_updated', harbor.account, before),
    ]);
    expect(await alex.methods()).toEqual(['7777', '6789']);
    expect(await alex.method(visa.id)).toMatchObject({ funding: 'debit', problem: null });

    // Somebody removes the card there, and the tenant's bank ends what they agreed to.
    await harbor.hear([await report('payment_method.detached', harbor.account, card)]);
    const { providerToken: account } = await alex.method(bank.id);
    const mandate = (status: string) =>
      report('mandate.updated', harbor.account, {
        id: 'mandate_1',
        status,
        payment_method: account,
      });
    expect(await harbor.hear([await mandate('active')])).toEqual([false]);
    expect(await alex.methods()).toEqual(['6789']);
    expect(await harbor.hear([await mandate('inactive')])).toEqual([true]);
    expect(await alex.methods()).toEqual([]);
    expect(await alex.method(bank.id)).toMatchObject({ problem: 'stopped' });
  });

  it('is taken by autopay when the tenant isn’t there', async () => {
    const alex = await renter();
    const { id } = await alex.add('bank');
    await client.autopay.create({
      data: {
        ...alex.who,
        unitId: alex.unitId,
        paymentMethodId: id,
        upTo: '1850.00',
        since: NOW,
        agreedAt: NOW,
      },
    });
    const { organizationId } = harbor;
    clock = new Date('2027-01-01T16:00:00.000Z');
    await takeAutopay(organizationId, { client, now: clock });
    const { params } = stripe.asked.findLast(({ what }) => what === 'POST /v1/payment_intents')!;
    expect(params).toMatchObject({ amount: `${RENT}`, off_session: 'true' });
    const payment = await client.payment.findFirstOrThrow({
      where: { leaseId: alex.leaseId, autopayRunId: { not: null } },
    });
    expect(payment.status).toBe('PENDING');
    await stripe.settle(harbor.accountId, payment.providerReference!, 'insufficient_funds');
    await harbor.hear(undefined, d('2027-01-05'));
    expect(await alex.row(payment.id)).toMatchObject({ status: 'FAILED', failure: 'money' });
  });

  it('stops when the account does, and what was paid stays paid', async () => {
    const elm = await stripeLandlord(client, stripe, NOW);
    try {
      const { who, leaseId, add } = await elm.renter();
      const { id } = await add('visa');
      const { paymentId } = await payRent(
        { ...who, leaseId, amountCents: RENT, paymentMethodId: id },
        { client, now: NOW },
      );
      const { organizationId, account, hear } = elm;
      account.cards = 'restricted';
      account.bank = 'restricted';
      await hear([await stripe.report('capability.updated', account, { id: 'card_payments' })]);
      expect(await providerOf(organizationId, { client })).toBeNull();
      // It can still give back what it took.
      await refundPayment(
        { organizationId, paymentId, amountCents: 1_000, idempotencyKey: 'part' },
        { client, now: NOW },
      );
      Object.assign(account, { cards: 'active' });
      await hear([await stripe.report('account.updated', account, { id: account.id })]);
      expect((await providerOf(organizationId, { client }))?.takes).toEqual(['card']);

      await hear([
        await stripe.report('account.application.deauthorized', account, { id: 'ca_1' }),
      ]);
      account.connected = false;
      expect(await providerOf(organizationId, { client })).toBeNull();
      const give = { organizationId, paymentId, idempotencyKey: 'rest' };
      await expect(refundPayment(give, { client })).rejects.toThrow('provider unavailable');
      expect(await client.payment.findUnique({ where: { id: paymentId } })).toMatchObject({
        status: 'SUCCEEDED',
      });
      // Nothing about it is heard any more.
      const news = await stripe.report('account.updated', account, { id: account.id });
      expect(await hear([news])).toEqual([false]);
    } finally {
      await client.organization.delete({ where: { id: elm.organizationId } });
    }
  });
});
