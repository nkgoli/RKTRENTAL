'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState, useTransition } from 'react';
import { removeChargeAction, saveChargeAction } from '@/app/(manager)/payments/actions';
import { Alert, Button, ConfirmDialog, Dialog, Field, Input, useToast } from '@/components/ui';
import type { ChargeProblems } from '@/lib/ledger/payment-input';
import { formatMoney } from '@/lib/ledger/statement';
import type { LedgerRowView } from './ledger-view';
import styles from './payment-dialog.module.css';

/** Puts a charge right, lowers it or lets it go. Rendered only while it is open. */
export function ChargeDialog({
  charge,
  onClose,
}: {
  charge: LedgerRowView & { chargeId: string };
  onClose: () => void;
}) {
  const formId = useId();
  const form = useRef<HTMLFormElement>(null);
  const router = useRouter();
  const toast = useToast();
  const [problems, setProblems] = useState<ChargeProblems>({});
  const [message, setMessage] = useState('');
  const [asking, setAsking] = useState(false);
  const [pending, start] = useTransition();
  const { chargeId, description, dateLabel, amountCents, originalCents, byHand } = charge;
  const letGo = byHand ? 'Remove' : 'Waive';

  useEffect(() => {
    form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [problems]);

  const send = (action: typeof saveChargeAction, done: string, amount?: string) =>
    start(async () => {
      const data = new FormData(form.current!);
      if (amount) data.set('amount', amount);
      setMessage('');
      try {
        const saved = await action(chargeId, data);
        if ('saved' in saved) {
          onClose();
          toast.success(done);
          return router.refresh();
        }
        setProblems(saved.problems);
        setMessage(saved.message ?? '');
      } catch {
        setMessage('The charge could not be saved. Try again.');
      }
      setAsking(false);
    });

  return (
    <>
      <Dialog
        open
        onClose={onClose}
        title="Edit charge"
        size="sm"
        footer={
          <>
            {(byHand || amountCents > 0) && (
              <Button
                variant="danger"
                className={styles.remove}
                disabled={pending}
                onClick={() => setAsking(true)}
              >
                {letGo}
              </Button>
            )}
            <Button onClick={onClose}>Cancel</Button>
            <Button type="submit" form={formId} variant="primary" disabled={pending}>
              {pending ? 'Saving…' : 'Save'}
            </Button>
          </>
        }
      >
        <form
          id={formId}
          ref={form}
          className="form"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            send(saveChargeAction, 'Charge saved');
          }}
        >
          <input type="hidden" name="was" value={amountCents} />
          {message && <Alert tone="error">{message}</Alert>}
          <p className={styles.lease}>
            {description} · Due {dateLabel}
          </p>
          <Field
            label="Amount"
            hint={originalCents === undefined ? undefined : `Was ${formatMoney(originalCents)}`}
            error={problems.amount}
          >
            <Input
              name="amount"
              inputMode="decimal"
              autoComplete="off"
              defaultValue={(amountCents / 100).toLocaleString('en-US', {
                minimumFractionDigits: 2,
              })}
              required
            />
          </Field>
          <Field label="Reason" optional error={problems.reason}>
            <Input name="reason" autoComplete="off" maxLength={500} />
          </Field>
        </form>
      </Dialog>
      <ConfirmDialog
        open={asking}
        onClose={() => setAsking(false)}
        title={`${letGo} this charge?`}
        description={`${description} · ${formatMoney(amountCents)}`}
        confirmLabel={pending ? 'Saving…' : letGo}
        pending={pending}
        onConfirm={() =>
          byHand
            ? send(removeChargeAction, 'Charge removed', '0')
            : send(saveChargeAction, 'Charge waived', '0')
        }
      />
    </>
  );
}
