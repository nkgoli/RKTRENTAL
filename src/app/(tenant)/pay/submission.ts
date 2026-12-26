import type { AuthSession } from '@/lib/auth/session';
import { payRent, TenantPayError, type PayProblem } from '@/lib/tenant-pay';
import { parseAmountCents } from '@/lib/tenant-pay/core';

const NOTICE: Record<PayProblem, string> = {
  lease: 'payment-failed',
  method: 'invalid-method',
  unavailable: 'unavailable',
  changed: 'amount-changed',
  'nothing-due': 'nothing-due',
  amount: 'invalid-amount',
  failed: 'payment-failed',
};

/** Pays what the form says, and answers with the notice for the page. */
export async function submitRent(data: FormData, session: AuthSession): Promise<string> {
  const text = (name: string) => String(data.get(name) ?? '').trim();
  if (!session.tenantId) return 'payment-failed';
  if (text('confirmPayment') !== 'yes') return 'review-required';
  const amountCents = parseAmountCents(text('amount'));
  if (!amountCents) return 'invalid-amount';
  try {
    const { answered, duplicate, status } = await payRent({
      organizationId: session.organizationId,
      tenantId: session.tenantId,
      leaseId: text('leaseId'),
      amountCents,
      asked: text('asked'),
      paymentMethodId: text('paymentMethodId'),
    });
    if (!answered) return 'payment-unconfirmed';
    if (duplicate) return 'payment-duplicate';
    return status === 'SUCCEEDED' ? 'paid' : 'pending';
  } catch (error) {
    if (!(error instanceof TenantPayError)) throw error;
    return error.failure ? `failed-${error.failure}` : NOTICE[error.problem];
  }
}
