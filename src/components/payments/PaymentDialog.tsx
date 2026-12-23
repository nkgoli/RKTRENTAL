'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState, useSyncExternalStore, useTransition } from 'react';
import { createPortal } from 'react-dom';
import { removePaymentAction, savePaymentAction } from '@/app/(manager)/payments/actions';
import {
  Alert,
  Button,
  ConfirmDialog,
  Dialog,
  Field,
  FormRow,
  Input,
  Select,
  useToast,
} from '@/components/ui';
import type { PaidWithName, PaymentEntry } from '@/lib/ledger';
import { parseDollars, type PaymentProblems } from '@/lib/ledger/payment-input';
import type { AddedRent, PayableLease } from '@/lib/ledger/received';
import { formatMoney, isNumbered, PAID_WITH } from '@/lib/ledger/statement';
import { localToday } from '@/lib/local-day';
import { ledgerDate, monthRangeLabel } from './ledger-view';
import styles from './payment-dialog.module.css';

const never = () => () => {};
const typedAmount = (cents: number) =>
  cents > 0 ? (cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2 }) : '';

/** The address without its request for this form (`?record=`), if it has one. */
function withoutRecord(): string | null {
  const { pathname, searchParams, hash } = new URL(window.location.href);
  if (!searchParams.has('record')) return null;
  for (const name of ['record', 'lease']) searchParams.delete(name);
  return `${pathname}${searchParams.size ? `?${searchParams}` : ''}${hash}`;
}

/** Marks one opening of the form, so that a second Save is not a second payment. */
const newKey = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');

/**
 * Records money that came in outside the app, or puts right what was recorded. Rendered only while
 * it is open, and outside the page it was opened from.
 */
export function PaymentDialog({
  leases = [],
  leaseId: given = '',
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
  const form = useRef<HTMLFormElement>(null);
  const router = useRouter();
  const toast = useToast();
  const only = leases.length === 1 && !notice ? leases[0] : undefined;
  const [key] = useState(newKey);
  const [today] = useState(() => localToday());
  const [leaseId, setLeaseId] = useState(only?.id ?? given);
  const [amount, setAmount] = useState(() => {
    const cents = entry?.amountCents ?? amountCents;
    return cents ? typedAmount(cents) : null;
  });
  const [paidWith, setPaidWith] = useState<PaidWithName | null>(entry?.paidWith ?? null);
  const [number, setNumber] = useState(entry?.checkNumber ?? '');
  const [problems, setProblems] = useState<PaymentProblems>({});
  const [message, setMessage] = useState('');
  const [adds, setAdds] = useState<AddedRent | null>(null);
  const [removing, setRemoving] = useState(false);
  const [pending, start] = useTransition();
  const inBrowser = useSyncExternalStore(
    never,
    () => true,
    () => false,
  );

  useEffect(() => {
    const wrong = form.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    (wrong?.querySelector<HTMLElement>('input') ?? wrong)?.focus();
  }, [problems]);

  const lease = leases.find(({ id }) => id === leaseId);
  const shown = amount ?? typedAmount(lease?.owesCents ?? 0);
  // Said only when it is not simply what they owe.
  const left = lease ? lease.owesCents + (adds?.cents ?? 0) - (parseDollars(shown) ?? 0) : 0;
  const leaves =
    lease && parseDollars(shown) && left
      ? `Leaves ${formatMoney(Math.abs(left))} ${left > 0 ? 'open' : 'credit'}`
      : undefined;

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
  const save = (data: FormData) =>
    start(async () => {
      setMessage('');
      try {
        const saved = await savePaymentAction(entry?.id ?? null, data);
        if ('adds' in saved) {
          setProblems({});
          return setAdds(saved.adds);
        }
        if (!('problems' in saved)) return done(entry ? 'Payment saved' : 'Payment recorded');
        setProblems(saved.problems);
        setMessage(saved.message ?? '');
      } catch {
        setMessage('The payment could not be saved. Try again.');
      }
    });
  const remove = () =>
    start(async () => {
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

  const option = ({ id, label }: PayableLease) => (
    <option key={id} value={id}>
      {label}
    </option>
  );
  const ended = leases.filter(({ active }) => !active);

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
                {pending ? 'Saving…' : adds ? 'Add rent and save' : 'Save payment'}
              </Button>
            </>
          ) : (
            <Button onClick={close}>Close</Button>
          )
        }
      >
        {entry || leases.length ? (
          <form
            id={formId}
            ref={form}
            className="form"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              event.stopPropagation();
              save(new FormData(event.currentTarget));
            }}
          >
            <input type="hidden" name="key" value={key} />
            {adds && <input type="hidden" name="addsFrom" value={adds.from} />}
            {notice && <Alert tone="warning">{notice}</Alert>}
            {message && <Alert tone="error">{message}</Alert>}
            {only && !entry && (
              <p className={styles.lease} data-testid="dialog-lease">
                {only.label}
                <input type="hidden" name="leaseId" value={only.id} />
              </p>
            )}
            {!only && !entry && (
              <Field label="Lease" error={problems.leaseId}>
                <Select
                  name="leaseId"
                  value={lease ? leaseId : ''}
                  onChange={(event) => {
                    setLeaseId(event.target.value);
                    setAdds(null);
                  }}
                  required
                >
                  <option value="" disabled>
                    Choose a lease
                  </option>
                  {leases.filter(({ active }) => active).map(option)}
                  {ended.length > 0 && (
                    <optgroup label="Ended leases">{ended.map(option)}</optgroup>
                  )}
                </Select>
              </Field>
            )}
            <FormRow>
              <Field label="Amount" hint={leaves} error={problems.amount}>
                <Input
                  name="amount"
                  inputMode="decimal"
                  placeholder="1,850.00"
                  autoComplete="off"
                  value={shown}
                  onChange={(event) => setAmount(event.target.value)}
                  required
                />
              </Field>
              <Field label="Date received" error={problems.date}>
                <Input
                  name="date"
                  type="date"
                  max={today}
                  defaultValue={entry?.date ?? today}
                  onChange={() => setAdds(null)}
                  required
                />
              </Field>
            </FormRow>
            <fieldset
              className={styles.methods}
              role="radiogroup"
              aria-required="true"
              aria-invalid={problems.paidWith ? true : undefined}
              aria-describedby={problems.paidWith ? `${formId}-method` : undefined}
            >
              <legend className="field-label">Paid with</legend>
              <div>
                {(Object.keys(PAID_WITH) as PaidWithName[]).map((method) => (
                  <label key={method}>
                    <input
                      type="radio"
                      name="paidWith"
                      value={method}
                      checked={paidWith === method}
                      onChange={() => setPaidWith(method)}
                    />
                    {PAID_WITH[method]}
                  </label>
                ))}
              </div>
              {problems.paidWith && (
                <span className="field-error" id={`${formId}-method`} role="alert">
                  {problems.paidWith}
                </span>
              )}
            </fieldset>
            <FormRow>
              {isNumbered(paidWith) && (
                <Field
                  label={paidWith === 'CHECK' ? 'Check number' : 'Order number'}
                  optional
                  error={problems.checkNumber}
                >
                  <Input
                    name="checkNumber"
                    autoComplete="off"
                    maxLength={40}
                    value={number}
                    onChange={(event) => setNumber(event.target.value)}
                  />
                </Field>
              )}
              <Field
                label="Note"
                optional
                error={problems.note}
                className={isNumbered(paidWith) ? undefined : styles.wide}
              >
                <Input
                  name="note"
                  autoComplete="off"
                  maxLength={500}
                  defaultValue={entry?.note ?? ''}
                />
              </Field>
            </FormRow>
            {adds && (
              <Alert tone="warning">
                Also adds rent for {monthRangeLabel(adds.from, adds.until)}:{' '}
                {formatMoney(adds.cents)}
              </Alert>
            )}
          </form>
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
