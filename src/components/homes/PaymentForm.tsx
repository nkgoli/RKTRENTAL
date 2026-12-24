'use client';

import { useId } from 'react';
import type { Home } from '@/lib/homes/types';
import look from '../look/look.module.css';
import { PaymentFields, usePayment } from '../payments/PaymentFields';
import { useToast } from '../ui/Toast';

/** Rent that came in outside the app. */
export function PaymentForm({
  home,
  lease,
  done,
  cancel,
}: {
  home: Home;
  lease: string;
  done: () => void;
  cancel: () => void;
}) {
  const id = useId();
  const toast = useToast();
  const payment = usePayment({
    leases: [{ id: lease, label: home.name, owesCents: home.owesCents, active: true }],
    leaseId: lease,
    onSaved: () => {
      toast.success('Payment recorded', { label: 'View', href: `/leases/${lease}/ledger` });
      done();
    },
  });
  return (
    <PaymentFields
      id={id}
      payment={payment}
      className={look.form}
      lease={<input type="hidden" name="leaseId" value={lease} />}
    >
      <div className={look.end}>
        <button type="button" className="btn btn-secondary" onClick={cancel}>
          Cancel
        </button>
        <button type="submit" className="btn btn-primary" disabled={payment.pending}>
          {payment.save}
        </button>
      </div>
    </PaymentFields>
  );
}
