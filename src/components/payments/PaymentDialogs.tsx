'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import {
  leasesToMoveToAction,
  movePaymentAction,
  returnFeeAction,
  savePaymentNoteAction,
  saveReturnAction,
  undoReturnAction,
} from '@/app/(manager)/payments/actions';
import { SaveDialog } from '@/app/(manager)/leases/SaveDialog';
import { EntryDialog } from '@/components/returns/EntryDialog';
import { typed } from '@/components/returns/fields';
import { Alert, Field, FormRow, Input, useToast } from '@/components/ui';
import type { PaymentLease } from '@/lib/ledger';
import { parseAmount, type PaymentProblems, type ReturnProblems } from '@/lib/ledger/payment-input';
import type { AddedRent, PayableLease } from '@/lib/ledger/received';
import { formatMoney } from '@/lib/ledger/statement';
import { localToday } from '@/lib/local-day';
import { useEntry } from '../look/useEntry';
import { monthRangeLabel, paymentLine, type PaymentView } from './ledger-view';
import styles from './payment-dialog.module.css';
import { LeaseSelect } from './PaymentFields';

/** What can be done about a payment besides changing it or giving it back. Rendered only while open. */

/** The bank took it back: a check bounced, or a transfer was reversed. */
export function ReturnDialog({
  payment,
  lease,
  onClose,
}: {
  payment: PaymentView;
  lease: Pick<PaymentLease, 'balanceCents' | 'active'>;
  onClose: () => void;
}) {
  const [today] = useState(() => localToday());
  const { id, returned, leftCents } = payment;
  const [usual, setUsual] = useState('');
  /** Null until somebody types one: then it is what the lease asks for. */
  const [fee, setFee] = useState(returned && typed(returned.feeCents || null));
  const isNew = !returned;
  useEffect(() => {
    if (!isNew) return;
    let isOpen = true;
    // Without it there is still a field to type one into.
    returnFeeAction(id).then(
      (cents) => isOpen && setUsual(typed(cents || null)),
      () => {},
    );
    return () => {
      isOpen = false;
    };
  }, [id, isNew]);
  const shown = fee ?? usual;
  const open =
    lease.balanceCents + leftCents + (parseAmount(shown) ?? 0) - (returned?.feeCents ?? 0);
  return (
    <EntryDialog<ReturnProblems>
      noun="return"
      adding={{ verb: 'Record', done: 'recorded', title: 'Returned payment' }}
      id={returned && id}
      size="sm"
      removing={
        returned?.feeCents
          ? `The ${formatMoney(returned.feeCents)} fee is removed as well.`
          : undefined
      }
      ending={{
        label: 'Undo',
        title: 'Undo this return?',
        confirm: 'Undo',
        pending: 'Undoing…',
        done: 'Payment marked as received',
        failed: 'The return could not be undone. Try again.',
      }}
      onSave={(_, data) => saveReturnAction(id, data)}
      onRemove={undoReturnAction}
      onClose={onClose}
    >
      {(problems) => (
        <>
          <p className={styles.lease}>{paymentLine(payment)}</p>
          <FormRow>
            <Field label="Returned" error={problems.date}>
              <Input
                name="date"
                type="date"
                max={today}
                defaultValue={returned?.on ?? today}
                required
              />
            </Field>
            <Field
              label="Fee"
              optional
              hint={lease.active && open > 0 ? `Leaves ${formatMoney(open)} open` : undefined}
              error={problems.fee}
            >
              <Input
                name="fee"
                inputMode="decimal"
                autoComplete="off"
                value={shown}
                onChange={(event) => setFee(event.target.value)}
              />
            </Field>
          </FormRow>
        </>
      )}
    </EntryDialog>
  );
}

type Choice = Pick<PayableLease, 'id' | 'label' | 'active'>;

/** It was written down on the wrong lease. */
export function MoveDialog({ payment, onClose }: { payment: PaymentView; onClose: () => void }) {
  const router = useRouter();
  const toast = useToast();
  const { id } = payment;
  /** Null when they could not be loaded. */
  const [leases, setLeases] = useState<Choice[] | null | undefined>();
  const [chosen, setChosen] = useState('');
  /** What it adds there, for the manager to agree to. */
  const [adds, setAdds] = useState<AddedRent | null>(null);
  useEffect(() => {
    let isOpen = true;
    const loaded = (found: Choice[] | null) => isOpen && setLeases(found);
    leasesToMoveToAction(id).then(loaded, () => loaded(null));
    return () => {
      isOpen = false;
    };
  }, [id]);
  const { save, forget, ...entry } = useEntry<PaymentProblems>({
    noun: 'payment',
    id,
    onSave: async (_, data) => {
      const answer = await movePaymentAction(id, data);
      if (!('adds' in answer)) return answer;
      setAdds(answer.adds);
      return { problems: {} };
    },
    onSaved: () => {
      onClose();
      const to = leases?.find((lease) => lease.id === chosen);
      toast.push({
        ...{ tone: 'success', duration: 10_000 },
        message: `Payment moved to ${to?.label ?? 'the other lease'}`,
        action: { label: 'Open', href: `/leases/${chosen}/ledger` },
      });
      router.refresh();
    },
  });
  const failed = leases === null ? 'The leases could not be loaded. Try again.' : undefined;
  return (
    <SaveDialog
      title="Change lease"
      verb={adds ? 'Add rent and save' : 'Save'}
      entry={entry}
      save={save}
      close={onClose}
    >
      <p className={styles.lease}>{paymentLine(payment)}</p>
      <LeaseSelect
        leases={leases ?? []}
        ask={leases?.length === 0 ? 'No other leases' : undefined}
        chosen={chosen}
        choose={(lease) => {
          setChosen(lease);
          setAdds(null);
          forget();
        }}
        problem={entry.problems.leaseId ?? failed}
      />
      {adds && (
        <Alert tone="warning">
          Also adds rent for {monthRangeLabel(adds.from, adds.until)}: {formatMoney(adds.cents)}
          <input type="hidden" name="addsFrom" value={adds.from} />
        </Alert>
      )}
    </SaveDialog>
  );
}

/** What there is to remember about an online payment. */
export function NoteDialog({ payment, onClose }: { payment: PaymentView; onClose: () => void }) {
  const router = useRouter();
  const toast = useToast();
  const { save, ...entry } = useEntry<{ note?: string }>({
    noun: 'note',
    id: payment.id,
    onSave: (_, data) => savePaymentNoteAction(payment.id, data),
    onSaved: () => {
      onClose();
      toast.success('Note saved');
      router.refresh();
    },
  });
  return (
    <SaveDialog
      title={payment.note ? 'Edit note' : 'Add note'}
      size="sm"
      entry={entry}
      save={save}
      close={onClose}
    >
      <p className={styles.lease}>{paymentLine(payment)}</p>
      <Field label="Note" error={entry.problems.note}>
        <Input name="note" autoComplete="off" maxLength={500} defaultValue={payment.note ?? ''} />
      </Field>
    </SaveDialog>
  );
}
