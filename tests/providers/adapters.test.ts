import { describe, expect, it, vi } from 'vitest';
import {
  MockCompsProvider,
  MockPaymentsProvider,
  MockRentometerProvider,
  MockScreeningProvider,
} from '../../src/lib/providers/mock';
import { StripeTestPaymentsProvider } from '../../src/lib/providers/stripe';

describe('mock adapters', () => {
  it('uses provider tokens and idempotency keys for payments', async () => {
    const provider = new MockPaymentsProvider();
    const customer = await provider.createCustomer({
      organizationId: 'org-1',
      name: 'Alex Rivera',
      email: 'alex@example.com',
    });
    const method = await provider.attachPaymentMethod({
      customerId: customer.id,
      providerToken: 'pm_test_123',
      type: 'card',
    });
    // The same card saved by somebody else is another method.
    const attach = (customerId: string) =>
      provider.attachPaymentMethod({ customerId, providerToken: 'pm_test_123', type: 'card' });
    expect(await attach(customer.id)).toEqual(method);
    expect((await attach('cus_sam')).id).not.toBe(method.id);
    const input = {
      organizationId: 'org-1',
      customerId: customer.id,
      paymentMethodToken: method.id,
      type: 'card' as const,
      money: { amountCents: 185000, currency: 'usd' as const },
      idempotencyKey: 'rent-1',
    };
    expect(await provider.charge(input)).toEqual(await provider.charge(input));
    expect((await provider.charge({ ...input, type: 'ach', idempotencyKey: 'ach-1' })).status).toBe(
      'pending',
    );
    const declined = { paymentMethodToken: 'tok_mock_declined_0002', idempotencyKey: 'rent-2' };
    expect((await provider.charge({ ...input, ...declined })).status).toBe('failed');
    await expect(
      provider.attachPaymentMethod({
        customerId: customer.id,
        providerToken: '4111111111111111',
        type: 'card',
      }),
    ).rejects.toThrow();
    expect((await provider.refund({ chargeId: 'ch_1', idempotencyKey: 'refund-1' })).status).toBe(
      'succeeded',
    );
    expect((await provider.payout({ money: input.money, idempotencyKey: 'payout-1' })).status).toBe(
      'pending',
    );
  });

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

const waiting = {
  takenAt: new Date('2026-12-01T10:00:00Z'),
  now: new Date('2026-12-03T10:00:00Z'),
};

describe('the practice bank', () => {
  it('has the money after two days', async () => {
    const bank = new MockPaymentsProvider();
    const { takenAt, now } = waiting;
    expect(await bank.paymentStatus({ id: 'charge_1', takenAt, now })).toBe('succeeded');
    const sooner = new Date(now.getTime() - 1);
    expect(await bank.paymentStatus({ id: 'charge_1', takenAt, now: sooner })).toBe('pending');
    expect(await bank.paymentStatus({ id: 'pi_1', takenAt, now })).toBeNull();
  });
});

describe('Stripe test adapter', () => {
  const payment = {
    organizationId: 'org-1',
    customerId: 'cus_test',
    paymentMethodToken: 'pm_test',
    type: 'card' as const,
    money: { amountCents: 185000, currency: 'usd' as const },
    idempotencyKey: 'charge-1',
  };
  const answered = (status: number, body: object) =>
    new StripeTestPaymentsProvider(
      'sk_test_example',
      (async () => new Response(JSON.stringify(body), { status })) as typeof fetch,
    );

  it('requires a test key and sends tokens to Stripe with idempotency', async () => {
    expect(() => new StripeTestPaymentsProvider('sk_live_bad')).toThrow();
    const fetcher = vi.fn(
      async () =>
        new Response(JSON.stringify({ id: 'pi_test_1', status: 'succeeded' }), { status: 200 }),
    );
    const provider = new StripeTestPaymentsProvider('sk_test_example', fetcher as typeof fetch);
    const result = await provider.charge(payment);
    expect(result).toEqual({ id: 'pi_test_1', status: 'succeeded' });
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.stripe.com/v1/payment_intents');
    expect((init.headers as Record<string, string>)['Idempotency-Key']).toBe('charge-1');
    expect(String(init.body)).toContain('payment_method=pm_test');
    // Its reports about this payment name the organization, or they would be refused.
    expect(new URLSearchParams(String(init.body)).get('metadata[organizationId]')).toBe('org-1');
  });

  it.each([
    ['a declined card', 402, { type: 'card_error', payment_intent: { id: 'pi_1' } }, 'pi_1'],
    ['one that Stripe gives no payment for', 402, { type: 'card_error' }, ''],
  ])('takes %s for an answer', async (_, status, error, id) => {
    await expect(answered(status, { error }).charge(payment)).resolves.toEqual({
      id,
      status: 'failed',
    });
  });

  it.each([
    [400, { error: { type: 'idempotency_error', message: 'Used with another card' } }, /another/],
    [500, { error: { type: 'api_error' } }, 'Stripe request failed'],
    [200, {}, 'Stripe request failed'],
  ])('does not take anything else for an answer: %i %j', async (status, body, message) => {
    await expect(answered(status, body).charge(payment)).rejects.toThrow(message);
  });

  it.each([
    ['succeeded', 'succeeded'],
    ['processing', 'pending'],
    ['requires_action', 'pending'],
    ['requires_payment_method', 'failed'],
    ['canceled', 'failed'],
  ])('knows how a payment ended: %s is %s', async (status, outcome) => {
    const { charge, ...asked } = { charge: 'pi_1', ...waiting };
    const stripe = answered(200, { id: charge, status });
    expect(await stripe.paymentStatus({ id: charge, ...asked })).toBe(outcome);
  });

  it('knows only the payments of its account, and says when it can’t be asked', async () => {
    for (const status of [401, 403, 404])
      expect(await answered(status, {}).paymentStatus({ id: 'pi_1', ...waiting })).toBeNull();
    const down = answered(503, { error: { message: 'Down' } });
    await expect(down.paymentStatus({ id: 'pi_1', ...waiting })).rejects.toThrow('Down');
    // One that was made with the practice bank is not worth a question.
    expect(await down.paymentStatus({ id: 'charge_1', ...waiting })).toBeNull();
  });
});
