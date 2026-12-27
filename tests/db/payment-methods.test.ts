import type { PrismaClient } from '@prisma/client';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { connect } from '@/lib/db/connect';
import { applyPaymentWebhook, refundPayment } from '@/lib/ledger';
import { loadPropertyLedger } from '@/lib/ledger/property-ledger';
import { addMethodPage, keepAddedMethod, removeMethod, savedMethods } from '@/lib/payments/methods';
import { MockPaymentsProvider } from '@/lib/providers/mock';
import { loadTenantPayView, payRent } from '@/lib/tenant-pay';
import { createLandlord, d, savedMethod } from './landlord';
import { rolledBack } from './rolled-back';

const now = new Date('2026-12-20T15:00:00Z');
const RENT = 185_000;

/** Alex owes December, and pays through the test provider. */
async function renter(client: PrismaClient) {
  const landlord = await createLandlord(client, now);
  const { organizationId } = landlord;
  const dates = { startDate: d('2026-12-01'), endDate: d('2027-11-30') };
  const { id: leaseId, tenantId } = await landlord.lease(dates);
  await landlord.post();
  const provider = new MockPaymentsProvider();
  const alex = { organizationId, tenantId };
  const options = { client, provider, now };
  const add = async (id: string, who = alex) => (await keepAddedMethod(who, id, options))!.id;
  const saved = async () =>
    (await savedMethods(alex, provider, client)).map(({ id, type, last4 }) => [id, type, last4]);
  const pay = (paymentMethodId: string, amountCents = RENT) =>
    payRent({ ...alex, leaseId, amountCents, paymentMethodId }, options);
  const view = async () => (await loadTenantPayView(organizationId, tenantId, now, client))!;
  return { ...landlord, dates, leaseId, alex, provider, options, add, saved, pay, view };
}

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('payment methods (PostgreSQL)', () => {
  const prisma = connect();
  afterEach(() => vi.unstubAllEnvs());
  afterAll(() => prisma.$disconnect());

  it('are added on the provider’s page, and saved once', () =>
    rolledBack(prisma, async (client) => {
      const { alex, provider, options, add, saved, dates, ...h } = await renter(client);
      const addMethod = vi.spyOn(provider, 'addMethod');
      const ask = {
        type: 'card' as const,
        back: '/pay',
        origin: () => 'https://rentals.example',
      };
      expect(await addMethodPage(alex, ask, options)).toBe(
        '/pay/methods/test?type=card&back=%2Fpay',
      );
      expect(addMethod).toHaveBeenLastCalledWith({
        ...ask,
        payer: { ...alex, name: 'Alex Rivera', email: null },
        customer: null,
      });
      const card = await add('card');
      expect(await saved()).toEqual([[card, 'card', '4242']]);
      // The page they came back to is opened again.
      expect(await add('card')).toBe(card);
      const bank = await add('bank');
      expect(await saved()).toEqual([
        [card, 'card', '4242'],
        [bank, 'ach', '6789'],
      ]);
      expect(await keepAddedMethod(alex, 'nothing', options)).toBeNull();
      // Whoever the provider knows already stays the same there.
      await client.paymentMethod.update({ where: { id: card }, data: { customer: 'cus_alex' } });
      await addMethodPage(alex, ask, options);
      expect(addMethod).toHaveBeenLastCalledWith(expect.objectContaining({ customer: 'cus_alex' }));

      // Only somebody with a lease pays anything.
      const nobody = { organizationId: h.organizationId, tenantId: await h.tenant() };
      const draft = { ...nobody, tenantId: await h.tenant() };
      await h.lease({ ...dates, tenantId: draft.tenantId, status: 'DRAFT' });
      for (const who of [nobody, draft, { ...alex, organizationId: 'another' }]) {
        expect(await addMethodPage(who, ask, options)).toBeNull();
        expect(await keepAddedMethod(who, 'card', options)).toBeNull();
      }
    }));

  it('are only the tenant’s own, and only those that still work', () =>
    rolledBack(prisma, async (client) => {
      const { alex, provider, options, add, saved, pay, dates, ...h } = await renter(client);
      const sam = { ...alex, tenantId: (await h.lease(dates)).tenantId };
      const theirs = await add('card', sam);
      const gone = {
        removed: await savedMethod(client, alex, { removedAt: now }),
        closed: await savedMethod(client, alex, { problem: 'closed' }),
        // From before the landlord changed who takes the payments.
        elsewhere: await savedMethod(client, alex, { accountId: 'acct_before' }),
        another: await savedMethod(client, alex, { provider: 'stripe' }),
      };
      const charge = vi.spyOn(provider, 'charge');
      expect(await saved()).toEqual([]);
      for (const id of [theirs, ...Object.values(gone), 'nothing'])
        await expect(pay(id)).rejects.toMatchObject({
          message: 'Payment method not found',
          problem: 'method',
        });
      expect(await removeMethod(alex, theirs, options)).toBeNull();
      expect(await savedMethods(sam, provider, client)).toHaveLength(1);
      expect(charge).not.toHaveBeenCalled();
      expect(await client.payment.count({ where: { leaseId: h.leaseId } })).toBe(0);
    }));

  it('are removed by the tenant, unless autopay needs them', () =>
    rolledBack(prisma, async (client) => {
      const { alex, provider, options, add, saved, pay, leaseId } = await renter(client);
      const [card, bank] = [await add('card'), await add('bank')];
      await pay(card);
      const { unitId } = await client.lease.findUniqueOrThrow({ where: { id: leaseId } });
      const autopay = await client.autopay.create({
        data: {
          ...alex,
          unitId,
          paymentMethodId: card,
          upTo: '1850.00',
          since: now,
          agreedAt: now,
        },
      });
      const atProvider = vi.spyOn(provider, 'removeMethod');
      expect(await removeMethod(alex, card, options)).toBe('autopay');
      expect(await removeMethod(alex, bank, options)).toBe('removed');
      expect(await removeMethod(alex, bank, options)).toBeNull();
      expect(atProvider).toHaveBeenCalledOnce();
      expect(await saved()).toEqual([[card, 'card', '4242']]);

      await client.autopay.update({ where: { id: autopay.id }, data: { stoppedAt: now } });
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      atProvider.mockRejectedValueOnce(new Error('Connection lost'));
      expect(await removeMethod(alex, card, options)).toBe('removed');
      expect(errors).toHaveBeenCalledOnce();
      errors.mockRestore();
      expect(await saved()).toEqual([]);
      // What was paid with it still says so.
      expect(await client.payment.count({ where: { leaseId, paymentMethodId: card } })).toBe(1);
      // Added once more, it is the same one.
      expect(await add('card')).toBe(card);
      expect(await saved()).toEqual([[card, 'card', '4242']]);
    }));

  it('that a bank refuses for good aren’t offered again, and everybody sees why', () =>
    rolledBack(prisma, async (client) => {
      const { alex, organizationId, options, add, saved, pay, view, leaseId } =
        await renter(client);
      const [closed, empty] = [await add('bank'), await add('empty')];
      const sendBack = async (paymentId: string, failure: string) => {
        const { providerReference } = await client.payment.findUniqueOrThrow({
          where: { id: paymentId },
        });
        await applyPaymentWebhook(
          { provider: 'mock', organizationId, eventType: 'payment.failed' },
          JSON.stringify({ data: { providerReference, failure } }),
          client,
        );
      };
      // Without the money today, it can have it tomorrow.
      await sendBack((await pay(empty)).paymentId, 'money');
      expect(await saved()).toHaveLength(2);
      const { paymentId } = await pay(closed);
      await sendBack(paymentId, 'closed');
      expect(await saved()).toEqual([[empty, 'ach', '2227']]);
      await expect(pay(closed)).rejects.toThrow('Payment method not found');

      const { receipts, amountDue, methods } = await view();
      expect(amountDue.totalDueCents).toBe(RENT);
      expect(methods.map(({ id }) => id)).toEqual([empty]);
      expect(receipts.map(({ status, reason }) => [status, reason]).sort()).toEqual([
        ['FAILED', 'Account closed'],
        ['FAILED', 'Not enough money'],
      ]);
      const { propertyId } = await client.unit.findFirstOrThrow({
        where: { leases: { some: { id: leaseId } } },
      });
      const ledger = await loadPropertyLedger(organizationId, { propertyId }, now, client);
      expect(ledger.groups[0].payments.map(({ reason }) => reason).sort()).toEqual([
        'Account closed',
        'Not enough money',
      ]);
      // A word that the app doesn't know is no reason.
      const third = await pay(empty);
      await sendBack(third.paymentId, 'who knows');
      expect(await client.payment.findUnique({ where: { id: third.paymentId } })).toMatchObject({
        status: 'FAILED',
        failure: null,
      });
      expect(await removeMethod(alex, empty, options)).toBe('removed');
    }));

  it('are nothing to pay with while nobody takes payments', () =>
    rolledBack(prisma, async (client) => {
      const { alex, provider, add, view, leaseId } = await renter(client);
      const card = await add('card');
      expect(await view()).toMatchObject({
        online: { test: true, bankTakes: provider.bankTakes },
        methods: [{ id: card }],
      });
      vi.stubEnv('ROCKETRENTAL_SANDBOX', 'false');
      expect(await view()).toMatchObject({
        online: null,
        methods: [],
        amountDue: { totalDueCents: RENT },
      });
      const ask = { type: 'ach' as const, back: '/pay', origin: () => '' };
      expect(await addMethodPage(alex, ask, { client })).toBeNull();
      expect(await keepAddedMethod(alex, 'bank', { client })).toBeNull();
      await expect(
        payRent({ ...alex, leaseId, amountCents: RENT, paymentMethodId: card }, { client, now }),
      ).rejects.toMatchObject({ problem: 'unavailable' });
      // They can still be rid of it.
      expect(await removeMethod(alex, card, { client, now })).toBe('removed');
    }));

  it('have the money of a refund, wherever new payments go by then', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, provider, options, add, pay } = await renter(client);
      const card = await add('card');
      const { paymentId } = await pay(card);
      const refund = vi.spyOn(provider, 'refund');
      const back = () =>
        refundPayment({ organizationId, paymentId, idempotencyKey: 'once' }, options);
      const status = async () =>
        (await client.payment.findUniqueOrThrow({ where: { id: paymentId } })).status;
      // It was paid at an account that the app can't reach any more.
      await client.paymentMethod.update({
        where: { id: card },
        data: { accountId: 'acct_before' },
      });
      await expect(back()).rejects.toThrow('Payments provider unavailable');
      expect(refund).not.toHaveBeenCalled();
      await client.paymentMethod.update({ where: { id: card }, data: { accountId: null } });
      // The provider says no: the ledger doesn't say anything else.
      refund.mockResolvedValueOnce({ id: 'refund_no', status: 'failed' });
      await expect(back()).rejects.toThrow('not refunded by the provider');
      expect(await status()).toBe('SUCCEEDED');
      expect(await back()).toEqual({ refundedCents: RENT, duplicate: false });
      expect(await status()).toBe('REFUNDED');
    }));
});
