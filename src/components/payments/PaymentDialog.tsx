'use client';

import { useRouter } from 'next/navigation';
import { useId, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { removePaymentAction } from '@/app/(manager)/payments/actions';
import { Alert, Button, ConfirmDialog, Dialog, useToast } from '@/components/ui';
import type { PaymentEntry } from '@/lib/ledger';
import type { PayableLease } from '@/lib/ledger/received';
import { formatMoney } from '@/lib/ledger/statement';
import { ledgerDate } from './ledger-view';
import { LeaseChoice, PaymentFields, usePayment } from './PaymentFields';
import styles from './payment-dialog.module.css';

const never = () => () => {};

/** The address without its request for this form (`?record=`), if it has one. */
function withoutRecord(): string | null {
  const { pathname, searchParams, hash } = new URL(window.location.href);
  if (!searchParams.has('record')) return null;
  for (const name of ['record', 'lease']) searchParams.delete(name);
  return `${pathname}${searchParams.size ? `?${searchParams}` : ''}${hash}`;
}

/**
 * Records money that came in outside the app, or puts right what was recorded. Rendered only while
 * it is open, and outside the page it was opened from.
 */
export function PaymentDialog({
  leases = [],
  leaseId = '',
  amountCents,
  entry,
  notice,
  onClose,
  onSaved,
}: {
  /** The leases it can be for; with a single one there is nothing to choose. */
  leases?: PayableLease[];
  leaseId?: string;
  /** What it is expected to be, when that isn't everything that is owed. */
  amountCents?: number;
  /** The payment to change. */
  entry?: PaymentEntry;
  /** Why the lease has to be chosen after all. */
  notice?: string;
  onClose: () => void;
  onSaved?: () => void;
}) {
  const formId = useId();
  const router = useRouter();
  const toast = useToast();
  const only = leases.length === 1 && !notice ? leases[0] : undefined;
  const [removing, setRemoving] = useState(false);
  const inBrowser = useSyncExternalStore(
    never,
    () => true,
    () => false,
  );

  // Either way the address stops asking for the form, so that reloading does not open it again.
  const close = () => {
    const address = withoutRecord();
    if (address) window.history.replaceState(null, '', address);
    onClose();
  };
  const done = (result: string) => {
    onSaved?.();
    onClose();
    toast.success(result);
    // By the router here: a refresh right after replaceState never reaches the page.
    const address = withoutRecord();
    if (address) router.replace(address, { scroll: false });
    router.refresh();
  };
  const payment = usePayment({
    leases,
    leaseId: only?.id ?? leaseId,
    amountCents,
    entry,
    onSaved: () => done(entry ? 'Payment saved' : 'Payment recorded'),
  });
  const { pending, setMessage } = payment;
  const remove = () =>
    payment.start(async () => {
      setMessage('');
      try {
        const { message: refused } = await removePaymentAction(entry!.id);
        if (!refused) return done('Payment removed');
        setMessage(refused);
      } catch {
        setMessage('The payment could not be removed. Try again.');
      }
      setRemoving(false);
    });

  if (!inBrowser) return null;
  return createPortal(
    <>
      <Dialog
        open
        onClose={close}
        title={entry ? 'Edit payment' : 'Record payment'}
        footer={
          entry || leases.length ? (
            <>
              {entry && (
                <Button
                  variant="danger"
                  className={styles.remove}
                  disabled={pending}
                  onClick={() => setRemoving(true)}
                >
                  Remove
                </Button>
              )}
              <Button onClick={close}>Cancel</Button>
              <Button type="submit" form={formId} variant="primary" disabled={pending}>
                {payment.save}
              </Button>
            </>
          ) : (
            <Button onClick={close}>Close</Button>
          )
        }
      >
        {entry || leases.length ? (
          <PaymentFields
            id={formId}
            payment={payment}
            lease={
              !entry && (
                <>
                  {notice && <Alert tone="warning">{notice}</Alert>}
                  {only ? (
                    <p className={styles.lease} data-testid="dialog-lease">
                      {only.label}
                      <input type="hidden" name="leaseId" value={only.id} />
                    </p>
                  ) : (
                    <LeaseChoice payment={payment} />
                  )}
                </>
              )
            }
          />
        ) : (
          <p className="muted">No active leases.</p>
        )}
      </Dialog>
      {entry && (
        <ConfirmDialog
          open={removing}
          onClose={() => setRemoving(false)}
          title="Remove this payment?"
          description={`${formatMoney(entry.amountCents)} · ${ledgerDate(new Date(entry.date))}`}
          confirmLabel={pending ? 'Removing…' : 'Remove'}
          pending={pending}
          onConfirm={remove}
        />
      )}
    </>,
    document.body,
  );
}
