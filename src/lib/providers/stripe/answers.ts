import type Stripe from 'stripe';
import { own } from '@/lib/own';
import type { Failure } from '@/lib/payments/failures';
import type {
  AddedMethod,
  CardFunding,
  PaymentAnswer,
  PaymentMethodType,
  PaymentNews,
  RefundAnswer,
} from '../types';

/** What Stripe says, in the app's words. */

const FAILURES: Record<string, Failure> = {
  insufficient_funds: 'money',

  expired_card: 'expired',
  expired_payment_method: 'expired',
  invalid_expiry_month: 'expired',
  invalid_expiry_year: 'expired',

  account_closed: 'closed',
  bank_account_closed: 'closed',
  no_account: 'closed',
  invalid_account: 'closed',

  debit_not_authorized: 'stopped',
  payment_intent_mandate_invalid: 'stopped',
  revocation_of_authorization: 'stopped',
  revocation_of_all_authorizations: 'stopped',
  stop_payment_order: 'stopped',

  authentication_required: 'unconfirmed',
  mobile_device_authentication_required: 'unconfirmed',
  payment_intent_action_required: 'unconfirmed',
  payment_intent_authentication_failure: 'unconfirmed',

  amount_too_large: 'limit',
  card_velocity_exceeded: 'limit',
  charge_exceeds_source_limit: 'limit',
  charge_exceeds_transaction_limit: 'limit',
  payment_intent_rate_limit_exceeded: 'limit',
  withdrawal_count_limit_exceeded: 'limit',

  bank_account_restricted: 'unusable',
  bank_account_unusable: 'unusable',
  bank_account_unverified: 'unusable',
  card_not_supported: 'unusable',
  do_not_try_again: 'unusable',
  incorrect_number: 'unusable',
  invalid_number: 'unusable',
  lost_card: 'unusable',
  payment_intent_incompatible_payment_method: 'unusable',
  payment_method_bank_account_blocked: 'unusable',
  payment_method_restricted: 'unusable',
  payment_method_unexpected_state: 'unusable',
  pickup_card: 'unusable',
  restricted_card: 'unusable',
  stolen_card: 'unusable',
};

/** The parts of an error that say why. */
type Why = { code?: string; decline_code?: string; advice_code?: string; param?: string };

const failureOf = (
  { code, decline_code, advice_code, param }: Why,
  otherwise: 'declined' | 'unsent',
): Failure =>
  own(FAILURES, decline_code) ??
  own(FAILURES, code) ??
  // The bank doesn't say why, only that asking again is no use.
  (advice_code === 'do_not_try_again' ? 'unusable' : null) ??
  // Somebody removed it at Stripe.
  (code === 'resource_missing' && ['payment_method', 'customer'].includes(param ?? '')
    ? 'unusable'
    : otherwise);

/** Stripe names a thing by its id, or shows all of it. */
export const idOf = (value: string | { id: string } | null): string | null =>
  typeof value === 'string' ? value : (value?.id ?? null);

/** What became of a payment that Stripe knows. */
export function answerOf({
  id,
  status,
  last_payment_error: error,
}: Pick<Stripe.PaymentIntent, 'id' | 'status' | 'last_payment_error'>): PaymentAnswer {
  if (status === 'succeeded') return { id, status: 'succeeded' };
  if (status === 'processing') return { id, status: 'pending' };
  const without = status === 'canceled' ? 'unsent' : 'unconfirmed';
  return { id, status: 'failed', failure: error ? failureOf(error, 'declined') : without };
}

type StripeError = InstanceType<typeof Stripe.errors.StripeError>;
const isStripeError = (error: unknown): error is StripeError =>
  error instanceof Error && 'statusCode' in error && 'rawType' in error;

/**
 * Whether Stripe looked at a request and refused it. Nothing has happened then. With any other error,
 * that is open: it can come from the way there or back, or from a key that no longer works, and say
 * nothing about the same request the first time.
 */
export const isRefused = (error: unknown): error is StripeError =>
  isStripeError(error) &&
  [400, 402, 404].includes(error.statusCode ?? 0) &&
  error.type !== 'StripeIdempotencyError' &&
  error.type !== 'StripeRateLimitError';

/** Stripe can't be reached. The library has tried twice by then. */
export const isAway = (error: unknown): boolean =>
  error instanceof Error && 'type' in error && error.type === 'StripeConnectionError';

/** What it says about something that Stripe doesn't have, or not in this account. */
export const isMissing = (error: unknown): boolean =>
  isRefused(error) && (error.statusCode === 404 || error.code === 'resource_missing');

/**
 * There is no such account any more, or the landlord disconnected this app from it. A key that may not
 * read accounts gets a 403 as well: that says nothing about the account.
 */
export const isGone = (error: unknown): boolean =>
  isStripeError(error) && (error.statusCode === 404 || error.code === 'account_invalid');

/** A payment that was refused. The bank wasn't asked where Stripe has no payment for it. */
export const refusal = (error: StripeError): PaymentAnswer => ({
  id: error.payment_intent?.id ?? null,
  status: 'failed',
  failure: failureOf(error, error.payment_intent ? 'declined' : 'unsent'),
});

const REFUNDS: Record<string, RefundAnswer['status']> = {
  succeeded: 'succeeded',
  failed: 'failed',
  canceled: 'failed',
};
export const refundAnswer = ({ id, status }: Stripe.Refund): RefundAnswer => ({
  id,
  status: own(REFUNDS, status ?? undefined) ?? 'pending',
});

const sumOf = (all: readonly { amount: number }[]) =>
  all.reduce((sum, { amount }) => sum + amount, 0);

/** Says of a refund how much of it is the card's fee. */
export const CARD_FEE = 'card_fee';

/**
 * What has gone back of a payment that had arrived. A dispute can be about only a part of it, and most of
 * them begin as a question that moves no money: what counts is what Stripe took for it, and gave again.
 */
export function backOf(
  amount: number,
  refunds: readonly Pick<Stripe.Refund, 'amount' | 'status' | 'metadata'>[],
  disputes: readonly Pick<Stripe.Dispute, 'balance_transactions'>[],
): NonNullable<PaymentNews['back']> {
  const gone = refunds.filter(({ status }) => !['failed', 'canceled'].includes(status ?? ''));
  const refunded = sumOf(gone);
  const lost = Math.max(0, -sumOf(disputes.flatMap((one) => one.balance_transactions)));
  const taken = lost > 0 && refunded + lost >= amount;
  return {
    refundedCents: refunded + (taken ? 0 : lost),
    feeCents: sumOf(gone.map(({ metadata }) => ({ amount: Number(metadata?.[CARD_FEE] ?? 0) }))),
    taken,
  };
}

export const KINDS = { ach: 'us_bank_account', card: 'card' } as const satisfies Record<
  PaymentMethodType,
  string
>;

const BRANDS: Record<string, string> = {
  amex: 'American Express',
  cartes_bancaires: 'Cartes Bancaires',
  diners: 'Diners Club',
  discover: 'Discover',
  jcb: 'JCB',
  mastercard: 'Mastercard',
  unionpay: 'UnionPay',
  visa: 'Visa',
};

const FUNDING: Record<string, CardFunding> = {
  credit: 'credit',
  debit: 'debit',
  prepaid: 'prepaid',
};

/** How the app shows a card or a bank account. Null for anything else that can be paid with. */
export function looksOf({
  type,
  card,
  us_bank_account: bank,
}: Stripe.PaymentMethod): Pick<AddedMethod, 'type' | 'last4' | 'brand' | 'funding'> | null {
  if (type === KINDS.card && card)
    return {
      type: 'card',
      last4: card.last4,
      brand: own(BRANDS, card.display_brand ?? card.brand) ?? null,
      funding: own(FUNDING, card.funding) ?? null,
    };
  if (type === KINDS.ach && bank)
    return { type: 'ach', last4: bank.last4, brand: bank.bank_name, funding: null };
  return null;
}

/** What somebody set up to pay with. Null while there is nothing yet, or when it didn't work out. */
export function methodOf({
  id,
  status,
  payment_method: method,
  next_action: next,
}: Stripe.SetupIntent): Omit<AddedMethod, 'customer'> | null {
  if (!method || typeof method === 'string') return null;
  const looks = looksOf(method);
  if (!looks) return null;
  const about = { token: method.id, ...looks };
  // One that was removed since then is nobody's, and can't be used again.
  if (status === 'succeeded')
    return method.customer ? { ...about, setupId: null, confirmUrl: null } : null;
  const deposits = status === 'requires_action' && next?.verify_with_microdeposits;
  return deposits ? { ...about, setupId: id, confirmUrl: deposits.hosted_verification_url } : null;
}
