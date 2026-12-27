'use client';

import { useState } from 'react';
import { Badge } from '@/components/ui/Badge';
import { cx } from '@/components/ui/cx';
import { Dots } from '@/components/ui/Dots';
import type { PaymentLease } from '@/lib/ledger';
import { formatMoney } from '@/lib/ledger/statement';
import { paymentPill, type PaymentView } from './ledger-view';
import { PaymentMenu, RefundEdit, SettleButton } from './PaymentMenu';
import styles from './rent-ledger.module.css';

/**
 * Every payment on one lease term, including ones that settled no listed charge (credit), so
 * payment-only history stays visible without inventing charges. What went back of one is beneath it.
 */
export function PaymentHistory({
  heading,
  payments,
  lease,
  open,
}: {
  heading: string;
  payments: PaymentView[];
  lease: PaymentLease;
  open: boolean;
}) {
  // What waits for an answer is in view, and so is what was answered, to be put right.
  const asks = payments.some((payment) => payment.unanswered);
  const [asked, setAsked] = useState(asks);
  if (asks && !asked) setAsked(true);
  if (!payments.length) return null;
  return (
    <details className={styles.history} open={open || asked || undefined}>
      <summary>
        Payment history ({payments.length} {payments.length === 1 ? 'payment' : 'payments'})
      </summary>
      <ul className={styles.historyList} aria-label={`Payments on ${heading}`}>
        {payments.map((p) => {
          const pill = paymentPill(p);
          return (
            <li key={p.id} data-status={p.status}>
              <div className={styles.payment}>
                <span className={styles.main}>
                  <strong>{p.reference}</strong>
                  <small>
                    <Dots
                      items={[
                        p.dateLabel,
                        p.method !== p.reference && p.method,
                        p.returned?.dateLabel ? `Returned ${p.returned.dateLabel}` : p.reason,
                        p.unanswered && 'No answer from the bank',
                        p.note,
                      ]}
                    />
                  </small>
                </span>
                <span className={styles.status}>
                  <Badge tone={pill.tone}>{pill.label}</Badge>
                  {p.unanswered && <SettleButton payment={p} className={styles.review} />}
                </span>
                <span className={styles.amount}>
                  <strong>{formatMoney(p.amountCents)}</strong>
                  {p.creditCents > 0 && <small>{formatMoney(p.creditCents)} credit</small>}
                </span>
                <span className={cx(styles.menu, 'row-end')}>
                  <PaymentMenu payment={p} lease={lease} />
                </span>
              </div>
              {p.refunds.map((refund) => (
                <div key={refund.id} className={styles.refund}>
                  <span className={styles.main}>
                    <small>
                      <Dots items={['Refund', refund.dateLabel, refund.method, refund.note]} />
                    </small>
                  </span>
                  <span className={styles.amount}>−{formatMoney(refund.amountCents)}</span>
                  <RefundEdit payment={p} refund={refund} lease={lease} className={styles.view} />
                </div>
              ))}
            </li>
          );
        })}
      </ul>
    </details>
  );
}
