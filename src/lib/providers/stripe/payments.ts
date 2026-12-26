import type Stripe from 'stripe';
import { addedPath } from '@/lib/payments/paths';
import type {
  AddedMethod,
  PaymentAnswer,
  PaymentMethodType,
  PaymentNews,
  PaymentsProvider,
  RefundAnswer,
} from '../types';
import {
  answerOf,
  backOf,
  CARD_FEE,
  idOf,
  isMissing,
  isRefused,
  KINDS,
  methodOf,
  refundAnswer,
  refusal,
} from './answers';
import type { StripeServer } from './server';

const HOUR_MS = 3_600_000;
/** For what a page can do without: whoever opens it waits no longer than this. */
const SHORTLY = { timeout: 5_000, maxNetworkRetries: 0 };
const seconds = (date: Date) => Math.floor(date.getTime() / 1000);

type In<K extends keyof PaymentsProvider> = PaymentsProvider[K] extends
  ((input: infer Input) => unknown) | undefined
  ? Input
  : never;

/**
 * Takes the rent into a landlord's own Stripe account. Everything is in that account: the tenants, what
 * they saved and what they paid. The landlord is who they pay, and pays Stripe's fees.
 */
export class StripePaymentsProvider implements PaymentsProvider {
  readonly name = 'stripe';
  /** Stripe forgets a key after 24 hours at the earliest. */
  readonly remembersMs = 23 * HOUR_MS;
  readonly bankTakes = 'about 4 business days';
  readonly test: boolean;
  readonly accountId: string;
  private readonly stripe: Stripe;
  private readonly on: { stripeAccount: string };

  constructor(
    { stripe, live }: StripeServer,
    accountId: string,
    readonly takes: readonly PaymentMethodType[],
  ) {
    this.stripe = stripe;
    this.test = !live;
    this.accountId = accountId;
    this.on = { stripeAccount: accountId };
  }

  async addMethod(input: In<'addMethod'>): Promise<string> {
    const { payer, customer, type, back, origin } = input;
    const at = origin();
    const whose = { organizationId: payer.organizationId, tenantId: payer.tenantId };
    try {
      const { url } = await this.stripe.checkout.sessions.create(
        {
          mode: 'setup',
          currency: 'usd',
          allowed_payment_method_types: [KINDS[type]],
          // Where a bank can't confirm the account at once, two small deposits do.
          ...(type === 'ach' && {
            payment_method_options: { us_bank_account: { verification_method: 'automatic' } },
          }),
          ...(customer
            ? { customer }
            : { customer_creation: 'always', ...(payer.email && { customer_email: payer.email }) }),
          metadata: whose,
          setup_intent_data: { metadata: whose },
          success_url: `${at}${addedPath('{CHECKOUT_SESSION_ID}', back)}`,
          cancel_url: `${at}${back}`,
        },
        this.on,
      );
      if (!url) throw new Error('Stripe has no page for this');
      return url;
    } catch (error) {
      // The landlord can have removed them at Stripe. They start anew then.
      if (customer && isMissing(error)) return this.addMethod({ ...input, customer: null });
      throw error;
    }
  }

  async addedMethod({ id, payer }: In<'addedMethod'>): Promise<AddedMethod | null> {
    const session = await this.stripe.checkout.sessions
      .retrieve(id, { expand: ['setup_intent.payment_method'] }, this.on)
      .catch(nothing);
    const whose = session?.metadata;
    if (whose?.organizationId !== payer.organizationId || whose.tenantId !== payer.tenantId)
      return null;
    const { setup_intent: setup, customer } = session!;
    const added = setup && typeof setup !== 'string' && methodOf(setup);
    return added ? { ...added, customer: idOf(customer) } : null;
  }

  async confirmedMethod({ setupId }: In<'confirmedMethod'>): Promise<'yes' | 'no' | 'waits'> {
    const setup = await this.stripe.setupIntents
      .retrieve(setupId, { expand: ['payment_method'] }, { ...this.on, ...SHORTLY })
      .catch(nothing);
    const method = setup && methodOf(setup);
    if (!method) return 'no';
    return method.confirmUrl ? 'waits' : 'yes';
  }

  async removeMethod({ token }: In<'removeMethod'>): Promise<void> {
    // One that is gone already, or was never confirmed, is refused: it can't be paid with either.
    await this.stripe.paymentMethods.detach(token, {}, this.on).catch((error) => {
      if (!isRefused(error)) throw error;
    });
  }

  async charge({
    paymentId,
    organizationId,
    about,
    present,
    method,
    money,
    key,
  }: In<'charge'>): Promise<PaymentAnswer> {
    try {
      return answerOf(
        await this.stripe.paymentIntents.create(
          {
            amount: money.amountCents,
            currency: money.currency,
            ...(method.customer && { customer: method.customer }),
            payment_method: method.token,
            allowed_payment_method_types: [KINDS[method.type]],
            confirm: true,
            // Their bank confirmed a card when it was saved. One that wants to every time is refused:
            // the rent would be neither paid nor open until they did.
            ...(present ? { error_on_requires_action: true } : { off_session: true }),
            description: about,
            metadata: { organizationId, paymentId },
          },
          { ...this.on, idempotencyKey: key },
        ),
      );
    } catch (error) {
      if (isRefused(error)) return refusal(error);
      throw error;
    }
  }

  async findPayment({
    paymentId,
    customer,
    askedAt,
  }: In<'findPayment'>): Promise<PaymentAnswer | null> {
    const since = seconds(new Date(askedAt.getTime() - HOUR_MS));
    const all = this.stripe.paymentIntents.list(
      { ...(customer && { customer }), created: { gte: since }, limit: 100 },
      this.on,
    );
    for await (const intent of all)
      if (intent.metadata.paymentId === paymentId) return answerOf(intent);
    return null;
  }

  async paymentStatus({ id }: In<'paymentStatus'>): Promise<PaymentNews | null> {
    const intent = await this.stripe.paymentIntents
      .retrieve(id, { expand: ['latest_charge'] }, this.on)
      .catch(nothing);
    if (!intent) return null;
    const answer = answerOf(intent);
    const { latest_charge: charge } = intent;
    if (answer.status !== 'succeeded' || !charge || typeof charge === 'string') return answer;
    const its = { payment_intent: id, limit: 100 };
    const [refunds, disputes] = await Promise.all([
      charge.amount_refunded ? this.stripe.refunds.list(its, this.on) : null,
      charge.disputed ? this.stripe.disputes.list(its, this.on) : null,
    ]);
    return { ...answer, back: backOf(charge.amount, refunds?.data ?? [], disputes?.data ?? []) };
  }

  async refund({ chargeId, amountCents, feeCents, key }: In<'refund'>): Promise<RefundAnswer> {
    try {
      return refundAnswer(
        await this.stripe.refunds.create(
          {
            payment_intent: chargeId,
            amount: amountCents,
            ...(feeCents > 0 && { metadata: { [CARD_FEE]: feeCents } }),
          },
          { ...this.on, idempotencyKey: key },
        ),
      );
    } catch (error) {
      // Refunded there already, taken back by the bank, or more than there is in the account.
      if (isRefused(error)) return { id: null, status: 'failed' };
      throw error;
    }
  }
}

/** For what isn't there, or not in this account. */
function nothing(error: unknown): null {
  if (isMissing(error)) return null;
  throw error;
}
