import type { Prisma } from '@prisma/client';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import {
  setAutopay,
  stopAutopay,
  type AutopayChoice,
  type AutopayError,
} from '@/lib/autopay/settings';
import { takeAutopay } from '@/lib/autopay/take';
import { connect } from '@/lib/db/connect';
import { applyPaymentWebhook } from '@/lib/ledger';
import { addLateFees, setLateFees } from '@/lib/ledger/automatic-fees';
import { rentKey } from '@/lib/ledger/core';
import { askAboutPayments } from '@/lib/ledger/unanswered';
import { payRent } from '@/lib/tenant-pay';
import { agreed, at, autopayLandlord, due, RENT } from './autopay-landlord';
import { d } from './landlord';
import { rolledBack } from './rolled-back';

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('autopay (PostgreSQL)', () => {
  const prisma = connect();
  afterEach(() => vi.unstubAllEnvs());
  afterAll(() => prisma.$disconnect());

  it('pays the rent on the day it is due, and once', () =>
    rolledBack(prisma, async (client) => {
      const h = await autopayLandlord(client);
      const lease = await h.lease();
      const id = await h.autopay(lease);
      expect(await h.round(at('12-31T23:00'))).toBe(0);
      // It is still December in Hawaii.
      expect(await h.round(at('01-01T09:59'))).toBe(0);
      expect(h.charge).not.toHaveBeenCalled();
      expect(await h.round(due)).toBe(1);
      const run = await client.autopayRun.findFirstOrThrow({ where: { autopayId: id } });
      expect(run).toMatchObject({ leaseId: lease.id, dueDate: d('2027-01-01'), status: 'DONE' });
      expect(Number(run.amount)).toBe(1850);
      const payment = await client.payment.findFirstOrThrow({ where: { autopayRunId: run.id } });
      expect(payment).toMatchObject({
        leaseId: lease.id,
        paymentMethodId: run.paymentMethodId,
        status: 'SUCCEEDED',
        paidAt: due,
        createdAt: due,
        askedAt: due,
        providerReference: expect.stringMatching(/^charge_/),
      });
      // With the card's fee, which isn't rent.
      expect([Number(payment.amount), Number(payment.cardFee)]).toEqual([1850, 53.65]);
      expect(h.charge).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          organizationId: h.organizationId,
          paymentId: payment.id,
          method: expect.objectContaining({ type: 'card' }),
          money: { amountCents: RENT + 5_365, currency: 'usd' },
          key: `autopay-${run.id}`,
        }),
      );
      expect(await h.open(lease.id)).toBe(0);
      // Every hour after that finds nothing more to do.
      expect(await h.round(at('01-01T16:00'))).toBe(0);
      expect(await h.round(at('01-20T16:00'))).toBe(0);
      expect(await h.paid(lease.id)).toEqual([[RENT, 'SUCCEEDED']]);
      expect(await h.round(at('02-01T15:00'))).toBe(1);
      expect(await h.runs(lease.id)).toEqual([
        ['2027-01-01', 'DONE'],
        ['2027-02-01', 'DONE'],
      ]);
    }));

  it('can pay it some days ahead, when the ledger doesn’t have it yet', () =>
    rolledBack(prisma, async (client) => {
      const h = await autopayLandlord(client);
      const lease = await h.lease();
      await h.autopay(lease, { daysBefore: 3, type: 'ach' });
      expect(await h.round(at('12-28T15:00'))).toBe(0);
      expect(await h.round(at('12-29T15:00'))).toBe(1);
      expect(await h.rent(lease.id)).toEqual(['2026-12-01', '2027-01-01']);
      expect(await h.paid(lease.id)).toEqual([[RENT, 'PENDING']]);
      expect(h.charge.mock.calls[0][0].money.amountCents).toBe(RENT);
      await h.post(due);
      expect(await h.rent(lease.id)).toEqual(['2026-12-01', '2027-01-01']);
      expect(await h.round()).toBe(0);
    }));

  it('leaves what was due before it was on, and what is paid already', () =>
    rolledBack(prisma, async (client) => {
      const h = await autopayLandlord(client);
      const [later, ahead, partly] = [await h.lease(), await h.lease(), await h.lease()];
      const since = at('01-02T11:00');
      await h.autopay(later, { since, agreedAt: since });
      await h.autopay(ahead);
      await h.autopay(partly);
      await h.pay(ahead.id, '1850.00', '2026-12-30', 'PENDING');
      await h.pay(partly.id, '600.00', '2026-12-30');
      expect(await h.round()).toBe(1);
      expect(await h.round(at('01-02T15:00'))).toBe(0);
      expect(await h.paid(later.id)).toEqual([]);
      expect(await h.runs(ahead.id)).toEqual([['2027-01-01', 'NOTHING']]);
      expect(await h.paid(partly.id)).toEqual([[125_000, 'SUCCEEDED']]);
      // A bank that sends the money back later doesn't start it again.
      await client.payment.updateMany({
        where: { leaseId: ahead.id, status: 'PENDING' },
        data: { status: 'FAILED' },
      });
      expect(await h.round(at('01-02T16:00'))).toBe(0);
    }));

  it('has one try: what is declined or sent back stays open', () =>
    rolledBack(prisma, async (client) => {
      const h = await autopayLandlord(client);
      const [card, bank] = [await h.lease(), await h.lease()];
      await h.autopay(card, { token: 'pm_declined' });
      await h.autopay(bank, { type: 'ach' });
      expect(await h.round()).toBe(1);
      expect(await h.paid(card.id)).toEqual([[RENT, 'FAILED']]);
      expect(await h.open(card.id)).toBe(RENT);
      const { providerReference } = await client.payment.findFirstOrThrow({
        where: { leaseId: bank.id, status: 'PENDING' },
      });
      await applyPaymentWebhook(
        { provider: 'mock', organizationId: h.organizationId, eventType: 'payment.failed' },
        JSON.stringify({ data: { providerReference } }),
        client,
      );
      expect(await h.paid(bank.id)).toEqual([[RENT, 'FAILED']]);
      expect(await h.round(at('01-03T15:00'))).toBe(0);
      expect(h.charge).toHaveBeenCalledTimes(2);
      expect(await h.runs(card.id)).toEqual([['2027-01-01', 'DONE']]);
    }));

  it('asks again where it got no answer, for the same money with the same key', () =>
    rolledBack(prisma, async (client) => {
      const h = await autopayLandlord(client);
      const lease = await h.lease();
      const id = await h.autopay(lease);
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      h.charge.mockRejectedValueOnce(new Error('no answer'));
      expect(await h.round()).toBe(0);
      expect(errors).toHaveBeenCalledTimes(1);
      // Nobody is asked for it meanwhile.
      expect(await h.paid(lease.id)).toEqual([[RENT, 'PENDING']]);
      expect(await h.round(at('01-01T16:00'))).toBe(0);
      expect(h.charge).toHaveBeenCalledTimes(1);
      // They turn it off, but the money may be on its way.
      await client.autopay.update({ where: { id }, data: { stoppedAt: due, upTo: '20.00' } });
      const again = { client, provider: h.provider, organizationId: h.organizationId };
      expect(await askAboutPayments({ ...again, now: at('01-01T16:00') })).toBe(1);
      const [[first], [second]] = h.charge.mock.calls;
      expect(second).toEqual(first);
      expect(await h.paid(lease.id)).toEqual([[RENT, 'SUCCEEDED']]);
      expect(await askAboutPayments({ ...again, now: at('01-01T17:00') })).toBe(0);
      expect(h.charge).toHaveBeenCalledTimes(2);
      errors.mockRestore();
    }));

  it('looks for it once the provider may have forgotten that it was asked', () =>
    rolledBack(prisma, async (client) => {
      const h = await autopayLandlord(client);
      const lease = await h.lease();
      await h.autopay(lease);
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      h.charge.mockRejectedValue(new Error('no answer'));
      expect(await h.round()).toBe(0);
      const again = { client, provider: h.provider, organizationId: h.organizationId };
      expect(await askAboutPayments({ ...again, now: at('01-02T08:59') })).toBe(0);
      expect(h.charge).toHaveBeenCalledTimes(2);
      // Asked for once more, it might be taken twice from now on.
      const find = vi.spyOn(h.provider, 'findPayment');
      expect(await askAboutPayments({ ...again, now: at('01-02T09:00') })).toBe(1);
      expect(h.charge).toHaveBeenCalledTimes(2);
      expect(find).toHaveBeenCalledOnce();
      // It never got there.
      expect(await h.paid(lease.id)).toEqual([[RENT, 'FAILED']]);
      expect(await client.payment.count({ where: { leaseId: lease.id, failure: 'unsent' } })).toBe(
        1,
      );
      expect(await h.open(lease.id)).toBe(RENT);
      // Autopay had its try. The tenant hears of it, and pays by hand.
      expect(await h.round(at('01-02T10:00'))).toBe(0);
      expect(await h.runs(lease.id)).toEqual([['2027-01-01', 'DONE']]);
      errors.mockRestore();
    }));

  it('makes up for days on which the server was off, and nobody pays a late fee for them', () =>
    rolledBack(prisma, async (client) => {
      const h = await autopayLandlord(client);
      const lease = await h.lease({ graceDays: 2 });
      await h.autopay(lease, { type: 'ach' });
      await setLateFees(h.organizationId, true, { client, now: agreed });
      expect(await h.round(at('01-05T12:30'))).toBe(1);
      expect(
        await client.payment.findFirst({ where: { leaseId: lease.id, status: 'PENDING' } }),
      ).toMatchObject({ createdAt: at('01-01T10:00') });
      expect(await addLateFees(h.organizationId, { client, now: at('01-05T12:30') })).toBe(0);
      // After more than five days, they are told instead. They may have paid in another way by then.
      await h.post(at('02-01T00:30'));
      expect(await h.round(at('02-07T12:30'))).toBe(0);
      expect(await h.runs(lease.id)).toEqual([
        ['2027-01-01', 'DONE'],
        ['2027-02-01', 'MISSED'],
      ]);
      expect(await h.paid(lease.id)).toHaveLength(1);
      expect(await addLateFees(h.organizationId, { client, now: at('02-07T12:30') })).toBe(0);
      // Without autopay, there is one.
      await client.autopayRun.updateMany({ data: { status: 'NOTHING' } });
      expect(await addLateFees(h.organizationId, { client, now: at('02-07T12:30') })).toBe(1);
    }));

  it('waits for the day by which a manager lets them pay', () =>
    rolledBack(prisma, async (client) => {
      const h = await autopayLandlord(client);
      const lease = await h.lease();
      await h.autopay(lease);
      const january = { amount: null, payBy: '2027-01-12' };
      await client.lease.update({
        where: { id: lease.id },
        data: { comingRent: { [rentKey(lease.id, '2027-01')]: january } },
      });
      expect(await h.round(due)).toBe(0);
      expect(await h.round(at('01-11T16:00'))).toBe(0);
      expect(await h.round(at('01-12T16:00'))).toBe(1);
      expect(await h.runs(lease.id)).toEqual([['2027-01-01', 'DONE']]);
      expect(await h.paid(lease.id)).toEqual([[RENT, 'SUCCEEDED']]);
    }));

  it('says so at once where payments aren’t connected', () =>
    rolledBack(prisma, async (client) => {
      const h = await autopayLandlord(client);
      const lease = await h.lease();
      await h.autopay(lease);
      vi.stubEnv('ROCKETRENTAL_SANDBOX', 'false');
      vi.stubEnv('STRIPE_SECRET_KEY', '');
      expect(await takeAutopay(h.organizationId, { client, now: due })).toBe(0);
      expect(await h.runs(lease.id)).toEqual([['2027-01-01', 'MISSED']]);
      // Connected again, it doesn't take what they were told to pay.
      expect(await h.round()).toBe(0);
    }));

  it('takes everybody’s part, and leaves the one that is declined', () =>
    rolledBack(prisma, async (client) => {
      const h = await autopayLandlord(client);
      const lease = await h.lease();
      const casey = await h.tenant('Casey Lee');
      await client.leaseTenant.create({
        data: { organizationId: h.organizationId, leaseId: lease.id, tenantId: casey },
      });
      await h.autopay(lease);
      const part = await h.autopay(
        { ...lease, tenantId: casey },
        { share: '800.00', upTo: '800.00', type: 'ach' },
      );
      expect(await h.round()).toBe(2);
      expect(await h.paid(lease.id)).toEqual([
        [80_000, 'PENDING'],
        [105_000, 'SUCCEEDED'],
      ]);
      await client.paymentMethod.updateMany({
        where: { tenantId: casey },
        data: { providerToken: 'pm_declined' },
      });
      expect(await h.round(at('02-01T15:00'))).toBe(1);
      expect((await h.paid(lease.id)).slice(2)).toEqual([
        [80_000, 'FAILED'],
        [105_000, 'SUCCEEDED'],
      ]);
      expect(await client.autopayRun.count({ where: { autopayId: part } })).toBe(2);
    }));

  it('goes on with the next lease of the home, up to what they agreed to', () =>
    rolledBack(prisma, async (client) => {
      const h = await autopayLandlord(client);
      const lease = await h.lease({ endDate: d('2026-12-31'), term: 'FIXED' });
      await h.autopay(lease);
      const next = await h.lease({
        ...{ unitId: lease.unitId, tenantId: lease.tenantId },
        startDate: d('2027-01-01'),
        endDate: d('2027-12-31'),
        monthlyRent: '1950.00',
      });
      expect(await h.round()).toBe(1);
      expect(await h.paid(lease.id)).toEqual([]);
      expect(await h.paid(next.id)).toEqual([[RENT, 'SUCCEEDED']]);
    }));

  it('is only for tenants with a signed lease that still runs', () =>
    rolledBack(prisma, async (client) => {
      const h = await autopayLandlord(client);
      const [left, sent, moved] = [await h.lease(), await h.lease(), await h.lease()];
      const ids = [await h.autopay(left), await h.autopay(sent), await h.autopay(moved)];
      await client.lease.update({ where: { id: left.id }, data: { status: 'ENDED' } });
      await client.payment.deleteMany({ where: { leaseId: sent.id } });
      await client.leaseAgreement.create({
        data: {
          organizationId: h.organizationId,
          leaseId: sent.id,
          version: 1,
          snapshot: {},
          snapshotHash: 'a'.repeat(64),
        },
      });
      // They have a lease, for another home.
      const other = await h.lease();
      await client.leaseTenant.updateMany({
        where: { leaseId: moved.id },
        data: { tenantId: other.tenantId },
      });
      expect(await h.round()).toBe(0);
      expect(h.charge).not.toHaveBeenCalled();
      const stopped = async (id: string) =>
        (await client.autopay.findUniqueOrThrow({ where: { id } })).stoppedAt;
      expect([await stopped(ids[0]), await stopped(ids[1]), await stopped(ids[2])]).toEqual([
        due,
        null,
        due,
      ]);
    }));

  describe('is the tenant’s own to set', () => {
    const NAME = 'Alex Rivera';
    const choice = (
      unitId: string,
      paymentMethodId: string,
      change: Partial<AutopayChoice> = {},
    ): AutopayChoice => ({
      unitId,
      paymentMethodId,
      daysBefore: 0,
      shareCents: null,
      rentCents: RENT,
      ...change,
    });
    const problem = (work: Promise<unknown>) =>
      work.then(
        () => null,
        (error: AutopayError) => error.problem,
      );

    it('for their home: on, changed and off again', () =>
      rolledBack(prisma, async (client) => {
        const h = await autopayLandlord(client);
        const { id, unitId, tenantId } = await h.lease();
        const tenant = { organizationId: h.organizationId, tenantId, name: NAME };
        const options = { client, provider: h.provider };
        const [bank, card] = [await h.method(tenantId, 'ach'), await h.method(tenantId, 'card')];
        const row = () =>
          client.autopay.findUniqueOrThrow({ where: { tenantId_unitId: { tenantId, unitId } } });
        const set = (change: Partial<AutopayChoice>, now: Date) =>
          setAutopay(tenant, choice(unitId, bank, change), { ...options, now });

        expect(await set({}, agreed)).toMatchObject({ change: 'on' });
        expect(await row()).toMatchObject({
          paymentMethodId: bank,
          since: agreed,
          agreedAt: agreed,
          stoppedAt: null,
        });
        const later = at('12-12T18:00');
        // Saved again without a change, nothing is new.
        expect(await set({}, later)).toMatchObject({ change: null });
        expect((await row()).agreedAt).toEqual(agreed);
        const { change } = await set({ daysBefore: 5, paymentMethodId: card }, later);
        expect(change).toBe('changed');
        expect(await row()).toMatchObject({
          paymentMethodId: card,
          since: agreed,
          agreedAt: later,
          daysBefore: 5,
        });

        expect(await stopAutopay(tenant, unitId, { client, now: later })).toBeTruthy();
        expect(await stopAutopay(tenant, unitId, { client, now: later })).toBeNull();
        expect((await row()).stoppedAt).toEqual(later);
        expect(await h.round()).toBe(0);
        const again = at('01-02T18:00');
        await set({}, again);
        expect(await row()).toMatchObject({ since: again, agreedAt: again, stoppedAt: null });
        expect(await h.said(id)).toEqual([
          'Autopay turned on by Alex Rivera: $1,850.00 a month, on the day rent is due',
          'Autopay changed by Alex Rivera: $1,850.00 a month, 5 days before rent is due',
          'Autopay turned off by Alex Rivera',
          'Autopay turned on by Alex Rivera: $1,850.00 a month, on the day rent is due',
        ]);
      }));

    it('and not for what they haven’t seen or what isn’t theirs', () =>
      rolledBack(prisma, async (client) => {
        const h = await autopayLandlord(client);
        const [own, other] = [await h.lease(), await h.lease()];
        const tenant = { organizationId: h.organizationId, tenantId: own.tenantId, name: NAME };
        const method = await h.method(own.tenantId);
        const refused = (change: Partial<AutopayChoice>, unitId = own.unitId) =>
          problem(
            setAutopay(tenant, choice(unitId, method, change), {
              client,
              provider: h.provider,
              now: agreed,
            }),
          );
        expect(await refused({}, other.unitId)).toBe('no-lease');
        expect(await refused({ rentCents: 180_000 })).toBe('rent-changed');
        expect(await refused({ daysBefore: 2 })).toBe('amount');
        // They live alone.
        expect(await refused({ shareCents: 90_000 })).toBe('amount');
        // Another tenant's, one that they removed, one that a bank refused for good, and one from before
        // the landlord changed the provider.
        const change = async (data: Prisma.PaymentMethodUncheckedUpdateInput) => {
          const id = await h.method(own.tenantId);
          await client.paymentMethod.update({ where: { id }, data });
          return id;
        };
        for (const paymentMethodId of [
          'nothing',
          await h.method(other.tenantId),
          await change({ removedAt: agreed }),
          await change({ problem: 'closed' }),
          await change({ accountId: 'acct_before' }),
        ])
          expect(await refused({ paymentMethodId })).toBe('method');
        expect(await client.autopay.count({ where: { organizationId: h.organizationId } })).toBe(0);
        await client.leaseTenant.create({
          data: {
            organizationId: h.organizationId,
            leaseId: own.id,
            tenantId: await h.tenant('Casey Lee'),
          },
        });
        expect(await refused({ shareCents: 0 })).toBe('amount');
        expect(await refused({ shareCents: RENT + 1 })).toBe('amount');
        expect(await refused({ shareCents: 90_000 })).toBeNull();
        expect(await stopAutopay(tenant, other.unitId, { client })).toBeNull();
      }));

    it('at the higher rent where the next lease has one', () =>
      rolledBack(prisma, async (client) => {
        const h = await autopayLandlord(client);
        const own = await h.lease({ endDate: d('2026-12-31'), term: 'FIXED' });
        await h.lease({
          ...{ unitId: own.unitId, tenantId: own.tenantId },
          startDate: d('2027-01-01'),
          endDate: d('2027-12-31'),
          monthlyRent: '1800.00',
        });
        const tenant = { organizationId: h.organizationId, tenantId: own.tenantId, name: NAME };
        const method = await h.method(own.tenantId);
        const refused = (now: Date, rentCents: number) =>
          problem(
            setAutopay(tenant, choice(own.unitId, method, { rentCents }), {
              client,
              provider: h.provider,
              now,
            }),
          );
        expect(await refused(agreed, 180_000)).toBe('rent-changed');
        expect(await refused(agreed, RENT)).toBeNull();
        // The first lease is over by then.
        expect(await refused(due, RENT)).toBe('rent-changed');
        expect(await refused(due, 180_000)).toBeNull();
      }));
  });

  describe('and somebody who pays by hand', () => {
    const organizations: string[] = [];
    afterAll(async () => {
      await prisma.organization.deleteMany({ where: { id: { in: organizations } } });
    });

    it('take the rent once between them, also from several servers', async () => {
      const h = await autopayLandlord(prisma);
      organizations.push(h.organizationId);
      const lease = await h.lease();
      await h.autopay(lease);
      await h.post(due);
      const byHand = payRent(
        {
          organizationId: h.organizationId,
          tenantId: lease.tenantId,
          leaseId: lease.id,
          amountCents: RENT,
          paymentMethodId: await h.method(lease.tenantId),
        },
        { client: prisma, provider: h.provider, now: due },
      ).then(
        ({ duplicate }) => (duplicate ? 0 : 1),
        () => 0,
      );
      const taken = await Promise.all([h.round(), h.round(), byHand, h.round()]);
      expect(taken.reduce((sum, count) => sum + count, 0)).toBeGreaterThanOrEqual(1);
      const payments = await prisma.payment.findMany({
        where: { leaseId: lease.id, createdAt: { gte: at('12-20T00:00') } },
      });
      expect(payments.map(({ status }) => status)).toEqual(['SUCCEEDED']);
      expect(new Set(h.charge.mock.calls.map(([{ key }]) => key)).size).toBe(1);
      expect(await h.open(lease.id)).toBe(0);
    });
  });
});
