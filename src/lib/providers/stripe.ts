import type {
  Money,
  PaymentMethodType,
  PaymentOutcome,
  PaymentResult,
  PaymentsProvider,
} from './types';

type StripeObject = {
  id: string;
  status?: string;
  type?: string;
  card?: { last4?: string };
  us_bank_account?: { last4?: string };
};

type StripeFault = { type?: string; message?: string; payment_intent?: { id?: string } };

class StripeError extends Error {
  constructor(readonly fault: StripeFault = {}) {
    super(fault.message ?? 'Stripe request failed');
  }
}

/** Stripe's REST API in test mode. Browser-side Stripe SDK supplies all payment method tokens. */
export class StripeTestPaymentsProvider implements PaymentsProvider {
  readonly name = 'stripe';
  constructor(
    private readonly secretKey: string,
    private readonly fetcher: typeof fetch = fetch,
    private readonly connectedAccountId?: string,
  ) {
    if (!secretKey.startsWith('sk_test_')) throw new Error('Stripe test secret required');
  }

  private send(path: string, init: RequestInit = {}) {
    return this.fetcher(`https://api.stripe.com/v1/${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${this.secretKey}`,
        ...(this.connectedAccountId ? { 'Stripe-Account': this.connectedAccountId } : {}),
        ...init.headers,
      },
    });
  }

  private async post(
    path: string,
    fields: Record<string, string | number | undefined>,
    key: string,
  ) {
    const body = new URLSearchParams();
    for (const [name, value] of Object.entries(fields))
      if (value !== undefined) body.set(name, String(value));
    const response = await this.send(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Idempotency-Key': key },
      body,
    });
    const result = (await response.json()) as StripeObject & { error?: StripeFault };
    if (!response.ok || !result.id) throw new StripeError(result.error);
    return result;
  }

  async createCustomer(input: { organizationId: string; email: string; name: string }) {
    if (!input.organizationId || !input.email || !input.name)
      throw new Error('Customer details required');
    const result = await this.post(
      'customers',
      {
        email: input.email,
        name: input.name,
        'metadata[organizationId]': input.organizationId,
      },
      `customer:${input.organizationId}:${input.email}`,
    );
    return { id: result.id };
  }

  async attachPaymentMethod(input: {
    customerId: string;
    providerToken: string;
    type: PaymentMethodType;
  }) {
    if (!input.customerId || !input.providerToken.startsWith('pm_'))
      throw new Error('Stripe payment method token required');
    const result = await this.post(
      `payment_methods/${encodeURIComponent(input.providerToken)}/attach`,
      {
        customer: input.customerId,
      },
      `attach:${input.customerId}:${input.providerToken}`,
    );
    if (result.type !== input.type && !(input.type === 'ach' && result.type === 'us_bank_account'))
      throw new Error('Payment method type mismatch');
    return {
      id: result.id,
      type: input.type,
      last4: result.card?.last4 ?? result.us_bank_account?.last4,
    };
  }

  async charge(input: {
    organizationId: string;
    customerId: string;
    paymentMethodToken: string;
    type: PaymentMethodType;
    money: Money;
    idempotencyKey: string;
  }): Promise<PaymentResult> {
    if (
      !input.organizationId ||
      !input.customerId ||
      !input.paymentMethodToken.startsWith('pm_') ||
      !Number.isSafeInteger(input.money.amountCents) ||
      input.money.amountCents <= 0 ||
      !input.idempotencyKey
    )
      throw new Error('Valid customer, token, amount and idempotency key required');
    try {
      const result = await this.post(
        'payment_intents',
        {
          amount: input.money.amountCents,
          currency: input.money.currency,
          customer: input.customerId,
          payment_method: input.paymentMethodToken,
          'payment_method_types[0]': input.type === 'ach' ? 'us_bank_account' : 'card',
          confirm: 'true',
          off_session: 'true',
          // What Stripe reports about this payment is only taken with this.
          'metadata[organizationId]': input.organizationId,
        },
        input.idempotencyKey,
      );
      return { id: result.id, status: paymentStatus(result.status) };
    } catch (error) {
      // A declined card is an answer: no money moved. After any other error, some may have.
      if (error instanceof StripeError && error.fault.type === 'card_error')
        return { id: error.fault.payment_intent?.id ?? '', status: 'failed' };
      throw error;
    }
  }

  async paymentStatus({ id }: { id: string }): Promise<PaymentOutcome | null> {
    if (!id.startsWith('pi_')) return null;
    const response = await this.send(`payment_intents/${encodeURIComponent(id)}`);
    // Not a payment of this account, or not an account any more.
    if ([401, 403, 404].includes(response.status)) return null;
    const { status, error } = (await response.json()) as StripeObject & { error?: StripeFault };
    if (!response.ok) throw new StripeError(error);
    if (status === 'succeeded') return 'succeeded';
    // After a bank has sent the money back, Stripe waits for another account.
    return status === 'canceled' || status === 'requires_payment_method' ? 'failed' : 'pending';
  }

  async refund(input: {
    chargeId: string;
    amountCents?: number;
    idempotencyKey: string;
  }): Promise<PaymentResult> {
    if (
      !input.chargeId ||
      !input.idempotencyKey ||
      (input.amountCents !== undefined &&
        (!Number.isSafeInteger(input.amountCents) || input.amountCents <= 0))
    )
      throw new Error('Valid charge, amount and idempotency key required');
    const result = await this.post(
      'refunds',
      {
        payment_intent: input.chargeId,
        amount: input.amountCents,
      },
      input.idempotencyKey,
    );
    return { id: result.id, status: paymentStatus(result.status) };
  }

  async payout(input: { money: Money; idempotencyKey: string }): Promise<PaymentResult> {
    if (
      !Number.isSafeInteger(input.money.amountCents) ||
      input.money.amountCents <= 0 ||
      !input.idempotencyKey
    )
      throw new Error('Valid payout amount and idempotency key required');
    const result = await this.post(
      'payouts',
      {
        amount: input.money.amountCents,
        currency: input.money.currency,
      },
      input.idempotencyKey,
    );
    return { id: result.id, status: paymentStatus(result.status) };
  }
}

function paymentStatus(status?: string): PaymentResult['status'] {
  if (status === 'succeeded' || status === 'paid') return 'succeeded';
  if (status === 'failed' || status === 'canceled') return 'failed';
  if (status === 'requires_action' || status === 'requires_payment_method')
    return 'requires_action';
  return 'pending';
}
