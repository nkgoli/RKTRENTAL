'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { settlePaymentAction } from '@/app/(manager)/payments/actions';
import { Alert, Button, Dialog, useToast } from '@/components/ui';
import { formatMoney } from '@/lib/ledger/statement';
import type { PaymentView } from './ledger-view';

/** The bank never said how a payment ended, so a manager says whether the money is there. */
export function SettlePayment({
  payment,
  onClose,
}: {
  payment: Pick<PaymentView, 'id' | 'amountCents' | 'reference' | 'dateLabel'>;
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
          <Button disabled={pending} onClick={() => settle(false)}>
            Not received
          </Button>
          <Button variant="primary" disabled={pending} onClick={() => settle(true)}>
            Received
          </Button>
        </>
      }
    >
      {message && <Alert tone="error">{message}</Alert>}
      <p>{[formatMoney(payment.amountCents), payment.reference, payment.dateLabel].join(' · ')}</p>
    </Dialog>
  );
}
