'use server';

import { randomUUID } from 'node:crypto';
import { refresh } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireArea } from '@/lib/auth/access';
import { sendAutopayMails } from '@/lib/autopay/mail';
import { stopAutopayOf } from '@/lib/autopay/settings';
import { leaseProblems, LeaseServiceError } from '@/lib/leases/error';
import { addExtra, changeExtra, extraChoices, removeExtra } from '@/lib/leases/extras';
import { setLateFeesFor, setOnlineFor } from '@/lib/leases/settings';
import { OwedChanges } from '@/lib/leases/terms';
import { applyLateFee, monthKey, refundPayment, runOwnerPayouts, type Cents } from '@/lib/ledger';
import { addCharge, ChargeChangeError, changeCharge, endCharge } from '@/lib/ledger/charges';
import { leasesToMoveTo, movePayment } from '@/lib/ledger/moved';
import {
  parseChargeInput,
  parseExtraInput,
  parseNewCharge,
  parseNote,
  parsePaymentInput,
  parsePayoutInput,
  parseReason,
  parseRefundAmount,
  parseRefundInput,
  parseReturnInput,
  parseSince,
  PaymentInputError,
  type ChargeProblems,
  type ExtraProblems,
  type PaymentProblems,
  type PayoutProblems,
  type RefundProblems,
  type ReturnProblems,
} from '@/lib/ledger/payment-input';
import { changePayout, PayoutError, recordPayout, removePayout } from '@/lib/ledger/payouts';
import {
  changeReceived,
  noteOnPayment,
  recordReceived,
  removeReceived,
  type AddedRent,
} from '@/lib/ledger/received';
import { changeRefund, recordRefund, removeRefund } from '@/lib/ledger/refunds-by-hand';
import { markReturned, returnFeeOf, undoReturned } from '@/lib/ledger/returned';
import { settleUnanswered } from '@/lib/ledger/unanswered';
import { sendAfterwards } from '@/lib/mail/news';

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

/** Runs it, or says in words why it can't be saved: beside its field, or above the form. */
async function saving<Saved extends object>(
  save: () => Promise<Saved>,
): Promise<Saved | { problems: PaymentProblems; message?: string }> {
  try {
    return await save();
  } catch (error) {
    if (!(error instanceof PaymentInputError)) throw error;
    return error.field
      ? { problems: { [error.field]: error.message } }
      : { problems: {}, message: error.message };
  }
}
/** The same for what has no fields. */
async function ending(end: () => Promise<void>): Promise<{ message?: string }> {
  const refused = await saving(async () => (await end(), {}));
  return 'problems' in refused ? { message: refused.message } : {};
}
const SAVED = { saved: true } as const;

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
  return saving<{ saved: true } | { adds: AddedRent }>(async () => {
    const result = paymentId
      ? await changeReceived(session, paymentId, input, { now })
      : await recordReceived(session.organizationId, { leaseId, key: keyOf(data) }, input, { now });
    return 'adds' in result ? result : SAVED;
  });
}

export async function removePaymentAction(paymentId: string): Promise<{ message?: string }> {
  const session = await requireArea('MONEY');
  return ending(() => removeReceived(session, paymentId));
}

/** Gives a payment back online, or keeps what a manager entered about money they gave back themselves. */
export async function saveRefundAction(
  paymentId: string,
  refundId: string | null,
  data: FormData,
): Promise<{ saved: true } | { problems: RefundProblems; message?: string }> {
  const session = await requireArea('MONEY');
  const { organizationId } = session;
  const now = new Date();
  if (!refundId && text(data, 'way') === 'online') {
    const parsed = parseRefundAmount(data);
    if (!parsed.ok) return { problems: parsed.problems };
    const refund = { paymentId, amountCents: parsed.data, idempotencyKey: keyOf(data) };
    return saving(async () => (await refundPayment({ organizationId, ...refund }, { now }), SAVED));
  }
  const parsed = parseRefundInput(data, now);
  if (!parsed.ok) return { problems: parsed.problems };
  return saving(async () => {
    if (refundId) await changeRefund(session, refundId, parsed.data, { now });
    else await recordRefund(organizationId, { paymentId, key: keyOf(data) }, parsed.data, { now });
    return SAVED;
  });
}

export async function removeRefundAction(refundId: string): Promise<{ message?: string }> {
  const session = await requireArea('MONEY');
  return ending(() => removeRefund(session, refundId));
}

/** What the lease of a payment asks for when that comes back. */
export async function returnFeeAction(paymentId: string): Promise<Cents> {
  const { organizationId } = await requireArea('MONEY');
  return returnFeeOf(organizationId, String(paymentId));
}

/** Keeps that the bank took a payment back, on which day, and what that costs. */
export async function saveReturnAction(
  paymentId: string,
  data: FormData,
): Promise<{ saved: true } | { problems: ReturnProblems; message?: string }> {
  const session = await requireArea('MONEY');
  const now = new Date();
  const parsed = parseReturnInput(data, now);
  if (!parsed.ok) return { problems: parsed.problems };
  return saving(async () => (await markReturned(session, paymentId, parsed.data, { now }), SAVED));
}

export async function undoReturnAction(paymentId: string): Promise<{ message?: string }> {
  const session = await requireArea('MONEY');
  return ending(() => undoReturned(session, paymentId));
}

/** The leases that a payment can go to. */
export async function leasesToMoveToAction(paymentId: string) {
  const { organizationId } = await requireArea('MONEY');
  return leasesToMoveTo(organizationId, String(paymentId));
}

/** Puts a payment on the lease it is for. */
export async function movePaymentAction(
  paymentId: string,
  data: FormData,
): Promise<SavePaymentResult> {
  const session = await requireArea('MONEY');
  const to = { leaseId: text(data, 'leaseId'), addsFrom: text(data, 'addsFrom') || undefined };
  const moved = await saving<{ moved: true } | { adds: AddedRent }>(() =>
    movePayment(session, paymentId, to, { now: new Date() }),
  );
  if ('moved' in moved) return SAVED;
  // The day stays what it is, so whatever is wrong with it is up to the lease.
  return 'problems' in moved && moved.problems.date
    ? { problems: { leaseId: moved.problems.date } }
    : moved;
}

/** Keeps what a manager writes down about an online payment. */
export async function savePaymentNoteAction(
  paymentId: string,
  data: FormData,
): Promise<{ saved: true } | { problems: { note?: string }; message?: string }> {
  const { organizationId } = await requireArea('MONEY');
  const parsed = parseNote(data);
  if (!parsed.ok) return { problems: parsed.problems };
  return saving(async () => (await noteOnPayment(organizationId, paymentId, parsed.data), SAVED));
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
    return SAVED;
  } catch (error) {
    if (!(error instanceof ChargeChangeError)) throw error;
    return error.field
      ? { problems: { [error.field]: error.message } }
      : { problems: {}, message: error.message };
  }
}

/** Adds a charge to a lease, or keeps what a manager made of one. An amount of nothing waives it. */
export async function saveChargeAction(
  chargeId: string | null,
  data: FormData,
): Promise<SaveChargeResult> {
  const session = await requireArea('MONEY');
  if (chargeId === null) {
    const leaseId = text(data, 'leaseId');
    const parsed = parseNewCharge(data);
    const noLease: ChargeProblems = leaseId ? {} : { leaseId: 'Choose a lease.' };
    if (!parsed.ok || !leaseId)
      return { problems: { ...noLease, ...(parsed.ok ? {} : parsed.problems) } };
    return changing(() => addCharge(session, { leaseId, key: keyOf(data) }, parsed.data));
  }
  const parsed = parseChargeInput(data);
  if (!parsed.ok) return { problems: parsed.problems };
  const was = text(data, 'was');
  return changing(() => changeCharge(session, String(chargeId), { ...parsed.data, was }));
}

/** Takes a charge off that was added by hand, and waives one of the lease. */
export async function endChargeAction(
  chargeId: string,
  seen: { was: string; reason: string },
): Promise<{ message?: string }> {
  const session = await requireArea('MONEY');
  const reason = parseReason(seen.reason);
  if (!reason.ok) return { message: reason.problems.reason };
  const was = String(seen.was);
  const ended = await changing(() =>
    endCharge(session, String(chargeId), { was, reason: reason.data }),
  );
  return 'problems' in ended ? { message: ended.message } : {};
}

/** Saved, or another amount would be owed today. That is said first, and then confirmed. */
export type SaveExtraResult =
  | { saved: true }
  | { owed: { before: Cents; after: Cents } }
  | { problems: ExtraProblems; message?: string };

async function charging(charge: () => Promise<void>): Promise<SaveExtraResult> {
  try {
    await charge();
    return SAVED;
  } catch (error) {
    if (!(error instanceof OwedChanges)) return leaseProblems(error);
    const { before, after } = error;
    return { owed: { before, after } };
  }
}

/** Adds what is charged with the rent of a lease, or taken off it, or keeps what a manager made of one. */
export async function saveExtraAction(
  extraId: string | null,
  data: FormData,
): Promise<SaveExtraResult> {
  const { organizationId, name: actorName } = await requireArea('MONEY');
  const leaseId = text(data, 'leaseId');
  const parsed = parseExtraInput(data);
  const since = parseSince(data);
  if (!leaseId || !parsed.ok || !since.ok) {
    const noLease: ExtraProblems = leaseId ? {} : { leaseId: 'Choose a lease.' };
    const [wrong, late] = [parsed, since].map((read) => (read.ok ? {} : read.problems));
    return { problems: { ...noLease, ...wrong, ...late } };
  }
  const options = { actorName, confirmed: text(data, 'confirmed') === 'yes' };
  return charging(() => {
    if (extraId === null)
      return addExtra(organizationId, leaseId, { id: keyOf(data), ...parsed.data }, options);
    const chosen = { id: String(extraId), was: text(data, 'was'), since: since.data };
    return changeExtra(organizationId, leaseId, chosen, parsed.data, options);
  });
}

/** Takes one off, from a month on or as if it had never been there. */
export async function removeExtraAction(extraId: string, data: FormData): Promise<SaveExtraResult> {
  const { organizationId, name: actorName } = await requireArea('MONEY');
  const since = parseSince(data);
  if (!since.ok) return { problems: since.problems };
  const chosen = { id: String(extraId), was: text(data, 'was'), since: since.data };
  const options = { actorName, confirmed: text(data, 'confirmed') === 'yes' };
  return charging(() => removeExtra(organizationId, text(data, 'leaseId'), chosen, options));
}

/** The months that something charged with the rent can begin or end with. */
export async function extraChoicesAction(leaseId: string) {
  const { organizationId } = await requireArea('MONEY');
  return extraChoices(organizationId, String(leaseId));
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

/** Turns something on or off for one lease, or says in words why it can't be. */
async function turning(turn: () => Promise<void>): Promise<{ problem?: string }> {
  try {
    await turn();
  } catch (error) {
    if (!(error instanceof LeaseServiceError)) throw error;
    return { problem: error.message };
  }
  refresh();
  return {};
}

/** Whether the app adds late fees on a lease, where it does so by itself. */
export async function setLeaseLateFeesAction(leaseId: string, on: boolean) {
  const session = await requireArea('MONEY');
  return turning(() => setLateFeesFor(session, String(leaseId), on === true));
}

/** Whether the tenants of a lease can pay online, where the others can. */
export async function setLeaseOnlineAction(leaseId: string, on: boolean) {
  const session = await requireArea('MONEY');
  return turning(() => setOnlineFor(session, String(leaseId), on === true));
}

/** Turns off a tenant's autopay, and writes to them. It is fine if it was off by now. */
export async function stopAutopayAction(
  tenantId: string,
  unitId: string,
): Promise<{ saved: true }> {
  const session = await requireArea('MONEY');
  const stopped = await stopAutopayOf(session, {
    tenantId: String(tenantId),
    unitId: String(unitId),
  });
  if (stopped)
    sendAfterwards(
      session,
      'Autopay email',
      (organizationId, channel) => sendAutopayMails(organizationId, channel, stopped),
      { atOnce: true },
    );
  return SAVED;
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
