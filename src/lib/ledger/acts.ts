import { isHeld, isManual, isOnline, refundedFrom, type LedgerPayment } from './core';

/** Whether a manager gave it back. What came in outside the app never goes back another way. */
export const isRefundByHand = (
  payment: Pick<LedgerPayment, 'providerReference' | 'depositReturnId'>,
  { refundedWith }: Pick<LedgerPayment, 'refundedWith'>,
): boolean => !payment.depositReturnId && (isManual(payment) || Boolean(refundedWith));

/** What a manager can do about a payment by hand. */
export type PaymentActs = {
  /** Its amount, its day and how it was paid. */
  edit: boolean;
  /** Give it back, or what is left of it. */
  refund: boolean;
  /** Give it back the way it came, through the provider. */
  refundOnline: boolean;
  /** Say that the bank took it back, or that it didn't. */
  returned: boolean;
  /** Put it on another lease. */
  move: boolean;
  /** Write something down about it. With what came in outside the app, that is part of editing it. */
  note: boolean;
  /** Say once more how it ended. */
  answer: boolean;
};

/**
 * What came in outside the app is the manager's to put right. An online payment is what the provider says
 * about it. What a deposit statement has settled stays as it is until the statement is reopened, and what
 * went back of a payment is changed as a refund.
 */
export function actsOf(payment: LedgerPayment): PaymentActs {
  const { status, depositReturnId, paidWith, returnedOn, answeredByHand } = payment;
  const free = !depositReturnId && !refundedFrom(payment);
  const manual = free && isManual(payment);
  const here = status === 'SUCCEEDED';
  const returned = status === 'FAILED' && Boolean(returnedOn);
  const edit = manual && (here || returned || status === 'REFUNDED');
  // A deposit from before the lease was entered belongs to that lease, and no bank has it any more.
  const usual = edit && !isHeld(payment);
  return {
    edit,
    refund: free && here,
    refundOnline: free && here && isOnline(payment),
    returned: usual && (returned || (here && paidWith !== 'CASH')),
    move: usual,
    note: free && !manual,
    answer: free && !manual && Boolean(answeredByHand) && status !== 'REFUNDED',
  };
}
