'use client';

import { useState } from 'react';
import { removeRefundAction, saveRefundAction } from '@/app/(manager)/payments/actions';
import { EntryDialog } from '@/components/returns/EntryDialog';
import { typed } from '@/components/returns/fields';
import { cx, Field, FormRow, Input } from '@/components/ui';
import type { PaymentLease } from '@/lib/ledger';
import { parseDollars, type RefundProblems } from '@/lib/ledger/payment-input';
import { formatMoney } from '@/lib/ledger/statement';
import { localToday } from '@/lib/local-day';
import look from '../look/look.module.css';
import { paymentLine, type PaymentView, type RefundView } from './ledger-view';
import { Handover, useHandover } from './PaidWith';
import styles from './payment-dialog.module.css';
import { newKey } from './PaymentFields';

const WAYS = { online: 'Online', outside: 'Outside the app' } as const;

/** Gives a payment back, or a part of it, or puts right what went back. Rendered only while it is open. */
export function RefundDialog({
  payment,
  refund,
  lease,
  request,
  onClose,
}: {
  payment: PaymentView;
  /** The one to put right. */
  refund?: RefundView;
  lease: Pick<PaymentLease, 'balanceCents' | 'active'>;
  /** What a link has in its address to open this form. */
  request?: string;
  onClose: () => void;
}) {
  const [key, setKey] = useState(newKey);
  const [today] = useState(() => localToday());
  const entry = refund?.entry;
  const { creditCents, leftCents, leftFeeCents } = payment;
  const [amount, setAmount] = useState(typed(entry?.amountCents ?? (creditCents || leftCents)));
  const hasWays = !refund && payment.acts.refundOnline;
  const [way, setWay] = useState<keyof typeof WAYS>(hasWays ? 'online' : 'outside');
  const by = useHandover(entry ?? undefined);

  const cents = parseDollars(amount) ?? 0;
  const was = refund?.amountCents ?? 0;
  const feeCents = way === 'online' ? Math.round((leftFeeCents * cents) / leftCents) : 0;
  // On a lease that is over it is a deposit that goes back, as far as anybody can tell.
  const open = lease.active ? lease.balanceCents - was + cents : 0;
  const hints = [
    feeCents && `Plus ${formatMoney(feeCents)} card fee`,
    open && `Leaves ${formatMoney(Math.abs(open))} ${open > 0 ? 'open' : 'credit'}`,
  ];
  const hint = cents > 0 && cents <= leftCents + was && hints.filter(Boolean).join(' · ');
  const online = { verb: 'Send', done: 'sent' };
  const byHand = { verb: 'Record', done: 'recorded' };
  return (
    <EntryDialog<RefundProblems>
      noun="refund"
      adding={{ ...(way === 'online' ? online : byHand), title: 'Refund payment' }}
      id={entry?.id ?? null}
      request={request}
      onSave={async (id, data) => {
        const saved = await saveRefundAction(payment.id, id, data);
        // Once it was turned down, it is asked for anew.
        if ('problems' in saved) setKey(newKey());
        return saved;
      }}
      onRemove={removeRefundAction}
      onClose={onClose}
    >
      {(problems) => (
        <>
          <input type="hidden" name="key" value={key} />
          <p className={styles.lease}>{paymentLine(payment)}</p>
          {hasWays && (
            <div
              className={cx(look.seg, look.wide)}
              role="radiogroup"
              aria-label="How it goes back"
            >
              {(Object.keys(WAYS) as (keyof typeof WAYS)[]).map((one) => (
                <label key={one}>
                  <input
                    type="radio"
                    name="way"
                    value={one}
                    checked={one === way}
                    onChange={() => setWay(one)}
                  />
                  {WAYS[one]}
                </label>
              ))}
            </div>
          )}
          <FormRow>
            <Field label="Amount" hint={hint || undefined} error={problems.amount}>
              <Input
                name="amount"
                inputMode="decimal"
                placeholder="50.00"
                autoComplete="off"
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
                required
              />
            </Field>
            {way === 'outside' && (
              <Field label="Refunded" error={problems.date}>
                <Input
                  name="date"
                  type="date"
                  max={today}
                  defaultValue={entry ? entry.date : today}
                  required
                />
              </Field>
            )}
          </FormRow>
          {way === 'outside' && (
            <Handover label="Refunded by" by={by} note={entry?.note} problems={problems} />
          )}
        </>
      )}
    </EntryDialog>
  );
}
