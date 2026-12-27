'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { settlePaymentAction } from '@/app/(manager)/payments/actions';
import { Alert, Button, Dialog, useToast } from '@/components/ui';
import { paymentLine, type PaymentView } from './ledger-view';

/** The bank never said how a payment ended, so a manager says whether the money is there. */
export function SettlePayment({
  payment,
  answered,
  onClose,
}: {
  payment: Pick<PaymentView, 'id' | 'amountCents' | 'reference' | 'dateLabel'>;
  /** What was said before, to be put right. */
  answered?: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const toast = useToast();
  const [message, setMessage] = useState('');
  const [pending, start] = useTransition();
  const settle = (received: boolean) =>
    start(async () => {
      setMessage('');
      try {
        const settled = await settlePaymentAction(payment.id, received);
        if ('problem' in settled) return setMessage(settled.problem);
        onClose();
        toast.success(settled.result);
        router.refresh();
      } catch {
        setMessage('The payment could not be saved. Try again.');
      }
    });
  return (
    <Dialog
      open
      onClose={onClose}
      title="Did this payment arrive?"
      size="sm"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          {answered !== false && (
            <Button
              variant={answered ? 'primary' : 'secondary'}
              disabled={pending}
              onClick={() => settle(false)}
            >
              Not received
            </Button>
          )}
          {!answered && (
            <Button variant="primary" disabled={pending} onClick={() => settle(true)}>
              Received
            </Button>
          )}
        </>
      }
    >
      {message && <Alert tone="error">{message}</Alert>}
      <p>{paymentLine(payment)}</p>
    </Dialog>
  );
}
