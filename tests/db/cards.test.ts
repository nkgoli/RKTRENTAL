import { PrismaClient } from '@prisma/client';
import { afterAll, describe, expect, it } from 'vitest';
import { loadAutopay } from '@/lib/autopay/load';
import { takeAutopay } from '@/lib/autopay/take';
import { addMethodPage, savedMethods } from '@/lib/payments/methods';
import { providerBehind, providerOf } from '@/lib/payments/provider';
import {
  cardFees,
  changePaymentSettings,
  paymentSettings,
  tenantCardFee,
} from '@/lib/payments/settings';
import { loadTenantPayView, payRent } from '@/lib/tenant-pay';
import { at, autopayLandlord, RENT } from './autopay-landlord';
import { createLandlord, d, savedMethod } from './landlord';
import { rolledBack } from './rolled-back';

const now = new Date('2026-12-05T15:00:00Z');
const dates = { startDate: d('2026-12-01'), endDate: d('2027-11-30') };

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('cards (PostgreSQL)', () => {
  const prisma = new PrismaClient();
  afterAll(() => prisma.$disconnect());

  it('cost a tenant what the state of the home allows, and only credit cards do', () =>
    rolledBack(prisma, async (client) => {
      const h = await createLandlord(client, now);
      const { organizationId } = h;
      const move = (state: string) =>
        client.property.updateMany({ where: { organizationId }, data: { state } });
      /** Somebody new pays December with a card, and it costs them so much more. */
      const fee = async (funding: string | null = 'credit') => {
        const { id: leaseId, tenantId } = await h.lease(dates);
        await h.post();
        const who = { organizationId, tenantId };
        const paymentMethodId = await savedMethod(client, who, { type: 'card', funding });
        const { feeRate } = (await loadTenantPayView(organizationId, tenantId, now, client))!;
        const paid = await payRent(
          { ...who, leaseId, amountCents: RENT, paymentMethodId },
          { client, now },
        );
        const { amount, cardFee } = await client.payment.findUniqueOrThrow({
          where: { id: paid.paymentId },
        });
        expect([Number(amount) * 100, Math.round(Number(cardFee) * 100)]).toEqual([
          RENT,
          paid.feeCents,
        ]);
        expect(paid.chargedCents).toBe(RENT + paid.feeCents);
        return { cents: paid.feeCents, feeRate };
      };
      expect(await fee()).toEqual({ cents: 5_365, feeRate: 290 });
      for (const funding of ['debit', 'prepaid', null])
        expect(await fee(funding)).toEqual({ cents: 0, feeRate: 290 });
      await move('OK');
      expect(await fee()).toEqual({ cents: 3_700, feeRate: 200 });
      await move('MA');
      expect(await fee()).toEqual({ cents: 0, feeRate: 0 });

      await move('TX');
      await changePaymentSettings(organizationId, { passProcessingFees: false }, client);
      expect(await fee()).toEqual({ cents: 0, feeRate: 0 });
      expect((await cardFees('nobody', client))('TX')).toBe(0);
    }));

  it('are named with the highest fee where a tenant has homes in two states', () =>
    rolledBack(prisma, async (client) => {
      const h = await createLandlord(client, now);
      const { organizationId } = h;
      const { tenantId } = await h.lease(dates);
      const who = { organizationId, tenantId };
      await client.property.updateMany({ where: { organizationId }, data: { state: 'OK' } });
      expect(await tenantCardFee(who, client)).toBe(200);
      const { id: propertyId } = await client.property.create({
        data: {
          organizationId,
          name: 'Elm House',
          type: 'SINGLE_UNIT',
          street: '4 Elm St',
          city: 'Dallas',
          state: 'TX',
          postalCode: '75201',
        },
      });
      const { id: unitId } = await client.unit.create({
        data: { organizationId, propertyId, number: '1', isImplicit: true },
      });
      // A draft binds nobody.
      const { id } = await h.lease({ ...dates, unitId, tenantId, status: 'DRAFT' });
      expect(await tenantCardFee(who, client)).toBe(200);
      await client.lease.update({ where: { id }, data: { status: 'ACTIVE' } });
      expect(await tenantCardFee(who, client)).toBe(290);
      expect(await tenantCardFee({ organizationId, tenantId: 'nobody' }, client)).toBe(0);
    }));

  it('can’t be used any more once the landlord switches them off', () =>
    rolledBack(prisma, async (client) => {
      const h = await autopayLandlord(client);
      const { organizationId } = h;
      const lease = await h.lease();
      const who = { organizationId, tenantId: lease.tenantId };
      await h.autopay(lease);
      const bank = await savedMethod(client, who);
      const card = await client.paymentMethod.findFirstOrThrow({ where: { ...who, type: 'card' } });
      const types = async () =>
        (await savedMethods(who, await providerOf(organizationId, { client }), client)).map(
          ({ type }) => type,
        );
      const paused = async () =>
        (await loadAutopay(organizationId, lease.tenantId, now, { client }))[0].on!.paused;
      expect(await types()).toEqual(['card', 'ach']);
      expect(await paused()).toBe(false);

      await changePaymentSettings(organizationId, { takesCards: false }, client);
      // The other setting stays as it was.
      expect(await paymentSettings(organizationId, client)).toEqual({
        takesCards: false,
        passProcessingFees: true,
      });
      expect(await types()).toEqual(['ach']);
      expect(await paused()).toBe(true);
      const view = (await loadTenantPayView(organizationId, lease.tenantId, now, client))!;
      expect(view.online).toMatchObject({ takes: ['ach'] });
      const page = (type: 'ach' | 'card') =>
        addMethodPage(who, { type, back: '/pay', origin: () => 'https://x.example' }, { client });
      expect(await page('card')).toBeNull();
      expect(await page('ach')).toContain('type=ach');
      const january = at('01-01T10:00');
      const pay = (paymentMethodId: string) =>
        payRent(
          { ...who, leaseId: lease.id, amountCents: RENT, paymentMethodId },
          { client, now: january },
        );
      await expect(pay(card.id)).rejects.toMatchObject({ problem: 'method' });
      expect(await takeAutopay(organizationId, { client, now: january })).toBe(0);
      expect(await h.runs(lease.id)).toEqual([['2027-01-01', 'MISSED']]);
      expect(await pay(bank)).toMatchObject({ status: 'PENDING', feeCents: 0 });
      // What was paid by card before can still be given back.
      expect(await providerBehind(organizationId, card, { client })).not.toBeNull();

      await changePaymentSettings(organizationId, { takesCards: true }, client);
      expect(await types()).toEqual(['card', 'ach']);
      expect(await paused()).toBe(false);
    }));
});
