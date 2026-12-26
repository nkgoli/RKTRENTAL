import { describe, expect, it } from 'vitest';
import {
  MockCompsProvider,
  MockPaymentsProvider,
  MockRentometerProvider,
  MockScreeningProvider,
  TEST_METHODS,
} from '../../src/lib/providers/mock';
import type { PaymentMethodType } from '../../src/lib/providers/types';

describe('test payments', () => {
  const provider = new MockPaymentsProvider();
  const alex = {
    organizationId: 'org-1',
    tenantId: 'alex',
    name: 'Alex Rivera',
    email: 'alex@example.com',
  };
  const add = async (id: string, payer = alex) => (await provider.addedMethod({ id, payer }))!;
  const charge = (
    { token, type }: { token: string; type: PaymentMethodType },
    { key = 'rent-1', amountCents = 185_000 } = {},
  ) =>
    provider.charge({
      paymentId: 'payment-1',
      organizationId: 'org-1',
      about: 'Maple Court · Unit 3A',
      present: true,
      method: { token, customer: null, type },
      money: { amountCents, currency: 'usd' },
      key,
    });

  it('come with their own bank accounts and cards, and a page to choose one on', async () => {
    expect(
      await provider.addMethod({
        payer: alex,
        customer: null,
        type: 'card',
        back: '/pay?now=1',
        origin: () => '',
      }),
    ).toBe('/pay/methods/test?type=card&back=%2Fpay%3Fnow%3D1');
    for (const type of ['ach', 'card'] as const)
      for (const { id, last4 } of TEST_METHODS[type])
        expect(await add(id)).toMatchObject({ type, last4, customer: null, brand: null });
    // Everybody saves their own.
    expect(await add('card')).toEqual(await add('card'));
    const others = [
      { ...alex, tenantId: 'sam' },
      { ...alex, organizationId: 'org-2' },
    ];
    for (const payer of others)
      expect((await add('card', payer)).token).not.toBe((await add('card')).token);
    expect(await provider.addedMethod({ id: 'pm_1', payer: alex })).toBeNull();
  });

  it('go through, are declined or come back, as the method says', async () => {
    const card = await add('card');
    const paid = await charge(card);
    expect(paid).toEqual({ id: expect.stringMatching(/^charge_/), status: 'succeeded' });
    // The same request has the same answer, another one doesn't.
    expect(await charge(card)).toEqual(paid);
    expect((await charge(card, { key: 'rent-2' })).id).not.toBe(paid.id);
    expect(await charge(await add('declined'))).toMatchObject({
      status: 'failed',
      failure: 'declined',
    });

    const takenAt = new Date('2026-12-01T10:00:00Z');
    const later = new Date('2026-12-03T10:00:00Z');
    const ended = async (id: string, now = later) =>
      provider.paymentStatus({ id: (await charge(await add(id))).id!, takenAt, now });
    for (const id of ['bank', 'empty']) {
      expect((await charge(await add(id))).status).toBe('pending');
      expect(await ended(id, new Date(later.getTime() - 1))).toMatchObject({ status: 'pending' });
    }
    expect(await ended('bank')).toMatchObject({ status: 'succeeded' });
    expect(await ended('empty')).toMatchObject({ status: 'failed', failure: 'money' });
    // It knows nothing about the payments of others.
    expect(await provider.paymentStatus({ id: 'pi_1', takenAt, now: later })).toBeNull();
    expect(await provider.findPayment()).toBeNull();
  });

  it('refuse what makes no sense', async () => {
    await expect(charge({ token: '4111111111111111', type: 'card' })).rejects.toThrow();
    for (const wrong of [{ key: '' }, { amountCents: 0 }, { amountCents: 10.5 }])
      await expect(charge(await add('card'), wrong)).rejects.toThrow();
    await expect(
      provider.refund({ chargeId: 'charge_1', amountCents: 100, feeCents: 0, key: '' }),
    ).rejects.toThrow();
  });

  it('give back, and pay owners', async () => {
    expect(
      await provider.refund({
        chargeId: 'charge_1',
        amountCents: 100,
        feeCents: 0,
        key: 'refund-1',
      }),
    ).toMatchObject({ status: 'succeeded' });
    const money = { amountCents: 185_000, currency: 'usd' as const };
    expect(await provider.payout({ money, key: 'payout-1' })).toMatchObject({ status: 'pending' });
  });
});

describe('mock adapters', () => {
  it('requires consent before requesting screening and returns a report', async () => {
    const provider = new MockScreeningProvider();
    const request = {
      applicationId: 'app-1',
      applicantName: 'Olivia Reed',
      applicantEmail: 'olivia@example.com',
      consent: { consentedAt: new Date('2026-10-08'), version: 'v1' },
    };
    const result = await provider.request(request);
    expect(await provider.status(result.id)).toBe('complete');
    expect((await provider.report(result.id)).creditScore).toBe(742);
    await expect(
      provider.request({ ...request, consent: { ...request.consent, revokedAt: new Date() } }),
    ).rejects.toThrow('consent');
  });

  it('returns bounded comparable rentals', async () => {
    const comps = await new MockCompsProvider().search({
      postalCode: '78704',
      bedrooms: 2,
      limit: 12,
    });
    expect(comps).toHaveLength(10);
    expect(comps[0].monthlyRentCents).toBeGreaterThan(0);
    const rentometer = new MockRentometerProvider(1);
    expect(rentometer.name).toBe('rentometer');
    expect((await rentometer.search({ postalCode: '78704', bedrooms: 2, limit: 10 })).length).toBe(
      3,
    );
  });
});
