'use server';

import { randomUUID } from 'node:crypto';
import { redirect } from 'next/navigation';
import { requireArea } from '@/lib/auth/access';
import { applyLateFee, monthKey, refundPayment, runOwnerPayouts } from '@/lib/ledger';
import { ChargeChangeError, changeCharge, removeCharge } from '@/lib/ledger/charges';
import {
  parseChargeInput,
  parsePaymentInput,
  parsePayoutInput,
  type ChargeProblems,
  type PaymentProblems,
  type PayoutProblems,
} from '@/lib/ledger/payment-input';
import { changePayout, PayoutError, recordPayout, removePayout } from '@/lib/ledger/payouts';
import {
  changeReceived,
  PaymentInputError,
  recordReceived,
  removeReceived,
  type AddedRent,
} from '@/lib/ledger/received';
import { settleUnanswered } from '@/lib/ledger/unanswered';

const text = (data: FormData, name: string) => String(data.get(name) ?? '').trim();

/** What stands for one opening of a form, so that a second Save isn't a second entry. */
function keyOf(data: FormData): string {
  const key = text(data, 'key');
  return /^[0-9a-f]{24}$/.test(key) ? key : randomUUID();
}

function back(notice: string, data: FormData): never {
  const month = text(data, 'month');
  const params = new URLSearchParams({ notice });
  if (month && /^\d{4}-\d{2}$/.test(month)) params.set('month', month);
  for (const key of ['propertyId', 'unitId']) {
    const value = text(data, key);
    if (value) params.set(key, value);
  }
  const filter = text(data, 'filter');
  if (['paid', 'open', 'late'].includes(filter)) params.set('filter', filter);
  redirect(`/payments?${params}`);
}

export type SavePaymentResult =
  { saved: true } | { adds: AddedRent } | { problems: PaymentProblems; message?: string };

/** Keeps what a manager entered about money that came in outside the app. */
export async function savePaymentAction(
  paymentId: string | null,
  data: FormData,
): Promise<SavePaymentResult> {
  const session = await requireArea('MONEY');
  const now = new Date();
  const leaseId = text(data, 'leaseId');
  const parsed = parsePaymentInput(data, now);
  const noLease = !paymentId && !leaseId ? { leaseId: 'Choose a lease.' } : {};
  if (!parsed.ok || noLease.leaseId)
    return { problems: { ...noLease, ...(parsed.ok ? {} : parsed.problems) } };
  const input = { ...parsed.data, addsFrom: text(data, 'addsFrom') || undefined };
  try {
    const result = paymentId
      ? await changeReceived(session, paymentId, input, { now })
      : await recordReceived(session.organizationId, { leaseId, key: keyOf(data) }, input, { now });
    return 'adds' in result ? result : { saved: true };
  } catch (error) {
    if (!(error instanceof PaymentInputError)) throw error;
    return error.field
      ? { problems: { [error.field]: error.message } }
      : { problems: {}, message: error.message };
  }
}

export async function removePaymentAction(paymentId: string): Promise<{ message?: string }> {
  const session = await requireArea('MONEY');
  try {
    await removeReceived(session, paymentId);
    return {};
  } catch (error) {
    if (error instanceof PaymentInputError) return { message: error.message };
    throw error;
  }
}

/** Whether a bank payment without an answer has arrived. The bank is asked once more before that. */
export async function settlePaymentAction(
  paymentId: string,
  received: boolean,
): Promise<{ result: string } | { problem: string }> {
  const session = await requireArea('MONEY');
  try {
    const settled = await settleUnanswered(session, paymentId, received);
    if (!settled.byBank)
      return { result: `Payment marked as ${settled.received ? 'received' : 'not received'}` };
    return { result: settled.received ? 'The bank says it was paid' : 'The bank sent it back' };
  } catch (error) {
    if (error instanceof PaymentInputError) return { problem: error.message };
    throw error;
  }
}

export type SaveChargeResult = { saved: true } | { problems: ChargeProblems; message?: string };

async function changing(change: () => Promise<void>): Promise<SaveChargeResult> {
  try {
    await change();
    return { saved: true };
  } catch (error) {
    if (error instanceof ChargeChangeError) return { problems: {}, message: error.message };
    throw error;
  }
}

/** Keeps what a manager made of a charge. An amount of nothing waives it. */
export async function saveChargeAction(
  chargeId: string,
  data: FormData,
): Promise<SaveChargeResult> {
  const session = await requireArea('MONEY');
  const parsed = parseChargeInput(data);
  if (!parsed.ok) return { problems: parsed.problems };
  const was = Number(text(data, 'was'));
  return changing(() => changeCharge(session, chargeId, { ...parsed.data, was }));
}

/** Takes a charge off that was added by hand. */
export async function removeChargeAction(
  chargeId: string,
  data: FormData,
): Promise<SaveChargeResult> {
  const session = await requireArea('MONEY');
  const parsed = parseChargeInput(data);
  if (!parsed.ok) return { problems: parsed.problems };
  const { reason } = parsed.data;
  return changing(() =>
    removeCharge(session, chargeId, { was: Number(text(data, 'was')), reason }),
  );
}

export async function applyLateFeeAction(data: FormData) {
  const session = await requireArea('MONEY');
  const month = text(data, 'month');
  const decision = await applyLateFee({
    organizationId: session.organizationId,
    leaseId: text(data, 'leaseId'),
    month,
    asOf: new Date(),
  }).catch((error) => {
    if (error instanceof Error && error.message === 'Lease not found') return null;
    throw error;
  });
  if (!decision) back('fee-failed', data);
  back(decision.eligible ? 'fee-applied' : `fee-${decision.reason}`, data);
}

export async function refundPaymentAction(data: FormData) {
  const session = await requireArea('MONEY');
  let notice: string;
  try {
    const { duplicate } = await refundPayment({
      organizationId: session.organizationId,
      paymentId: text(data, 'paymentId'),
      idempotencyKey: randomUUID(),
    });
    notice = duplicate ? 'refund-duplicate' : 'refunded';
  } catch (error) {
    console.error('A refund failed', error);
    notice = 'refund-failed';
  }
  back(notice, data);
}

/** Keeps what a manager entered about a payout they made themselves. */
export async function savePayoutAction(
  payoutId: string | null,
  data: FormData,
): Promise<{ saved: true } | { problems: PayoutProblems; message?: string }> {
  const { organizationId } = await requireArea('MONEY');
  const parsed = parsePayoutInput(data, new Date());
  if (!parsed.ok) return { problems: parsed.problems };
  try {
    await (payoutId === null
      ? recordPayout(organizationId, keyOf(data), parsed.data)
      : changePayout(organizationId, String(payoutId), parsed.data));
    return { saved: true };
  } catch (error) {
    if (error instanceof PayoutError) return { problems: {}, message: error.message };
    throw error;
  }
}

export async function removePayoutAction(payoutId: string): Promise<void> {
  const { organizationId } = await requireArea('MONEY');
  await removePayout(organizationId, String(payoutId));
}

export async function runPayoutsAction(data: FormData) {
  const session = await requireArea('MONEY');
  const month = text(data, 'month') || monthKey(new Date());
  // With one property on screen, only its amount was confirmed.
  const result = await runOwnerPayouts(session.organizationId, month, {
    propertyId: text(data, 'propertyId') || undefined,
  });
  back(result.sent ? 'payouts-sent' : 'payouts-none', data);
}
