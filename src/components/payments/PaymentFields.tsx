'use client';

import { useEffect, useId, useRef, useState, useTransition, type ReactNode } from 'react';
import { savePaymentAction } from '@/app/(manager)/payments/actions';
import { Alert, Field, FormRow, Input, Select } from '@/components/ui';
import type { PaidWithName, PaymentEntry } from '@/lib/ledger';
import { parseDollars, type PaymentProblems } from '@/lib/ledger/payment-input';
import type { AddedRent, PayableLease } from '@/lib/ledger/received';
import { formatMoney, isNumbered, PAID_WITH } from '@/lib/ledger/statement';
import { localToday } from '@/lib/local-day';
import look from '../look/look.module.css';
import { cx } from '../ui/cx';
import { monthRangeLabel } from './ledger-view';
import styles from './payment-dialog.module.css';

const typedAmount = (cents: number) =>
  cents > 0 ? (cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2 }) : '';

/** Marks one opening of the form, so that a second Save is not a second payment. */
const newKey = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');

export type PayableChoice = Pick<PayableLease, 'id' | 'label' | 'owesCents' | 'active'>;

/** Money that came in outside the app, while it is written down or put right. */
export function usePayment({
  leases = [],
  leaseId: given = '',
  amountCents,
  entry,
  onSaved,
}: {
  /** The leases it can be for; with a single one there is nothing to choose. */
  leases?: PayableChoice[];
  leaseId?: string;
  /** What it is expected to be, when that isn't everything that is owed. */
  amountCents?: number;
  /** The payment to change. */
  entry?: PaymentEntry;
  onSaved: () => void;
}) {
  const [key] = useState(newKey);
  const [today] = useState(() => localToday());
  const [leaseId, setLeaseId] = useState(given);
  const [amount, setAmount] = useState(() => {
    const cents = entry?.amountCents ?? amountCents;
    return cents ? typedAmount(cents) : null;
  });
  const [paidWith, setPaidWith] = useState<PaidWithName | null>(entry?.paidWith ?? null);
  const [number, setNumber] = useState(entry?.checkNumber ?? '');
  const [problems, setProblems] = useState<PaymentProblems>({});
  const [message, setMessage] = useState('');
  const [adds, setAdds] = useState<AddedRent | null>(null);
  const [pending, start] = useTransition();
  const lease = leases.find(({ id }) => id === leaseId);
  const shown = amount ?? typedAmount(lease?.owesCents ?? 0);
  // Said only when it is not simply what they owe.
  const left = lease ? lease.owesCents + (adds?.cents ?? 0) - (parseDollars(shown) ?? 0) : 0;
  return {
    entry,
    leases,
    lease,
    key,
    today,
    shown,
    paidWith,
    number,
    problems,
    message,
    adds,
    pending,
    leaves:
      lease && parseDollars(shown) && left
        ? `Leaves ${formatMoney(Math.abs(left))} ${left > 0 ? 'open' : 'credit'}`
        : undefined,
    /** What the button that saves it says. */
    save: pending ? 'Saving…' : adds ? 'Add rent and save' : 'Save payment',
    start,
    setAmount,
    setPaidWith(way: PaidWithName) {
      setPaidWith(way);
      setProblems((all) => ({ ...all, paidWith: undefined }));
    },
    setNumber,
    setMessage,
    /** What it adds is asked again for another day or lease. */
    ask: () => setAdds(null),
    choose(id: string) {
      setLeaseId(id);
      setAdds(null);
    },
    send: (data: FormData) =>
      start(async () => {
        setMessage('');
        try {
          const saved = await savePaymentAction(entry?.id ?? null, data);
          if ('adds' in saved) {
            setProblems({});
            return setAdds(saved.adds);
          }
          if (!('problems' in saved)) return onSaved();
          setProblems(saved.problems);
          setMessage(saved.message ?? '');
        } catch {
          setMessage('The payment could not be saved. Try again.');
        }
      }),
  };
}
export type PaymentDraft = ReturnType<typeof usePayment>;

/** The form for it. `children` stand at its end, such as the buttons of a panel. */
export function PaymentFields({
  payment,
  id,
  className,
  lease: chosen,
  children,
}: {
  payment: PaymentDraft;
  id: string;
  className?: string;
  /** The lease it is for, or the choice of one. Nothing for a payment that is only changed. */
  lease?: ReactNode;
  children?: ReactNode;
}) {
  const { problems, message, adds, paidWith, entry } = payment;
  const form = useRef<HTMLFormElement>(null);
  const method = useId();
  useEffect(() => {
    const wrong = form.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    (wrong?.querySelector<HTMLElement>('input') ?? wrong)?.focus();
  }, [problems]);
  return (
    <form
      id={id}
      ref={form}
      className={className ?? 'form'}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        event.stopPropagation();
        payment.send(new FormData(event.currentTarget));
      }}
    >
      <input type="hidden" name="key" value={payment.key} />
      {adds && <input type="hidden" name="addsFrom" value={adds.from} />}
      {message && <Alert tone="error">{message}</Alert>}
      {chosen}
      <FormRow>
        <Field label="Amount" hint={payment.leaves} error={problems.amount}>
          <Input
            name="amount"
            inputMode="decimal"
            placeholder="1,850.00"
            autoComplete="off"
            value={payment.shown}
            onChange={(event) => payment.setAmount(event.target.value)}
            required
          />
        </Field>
        <Field label="Received" error={problems.date}>
          <Input
            name="date"
            type="date"
            max={payment.today}
            defaultValue={entry?.date ?? payment.today}
            onChange={payment.ask}
            required
          />
        </Field>
      </FormRow>
      <fieldset
        className={look.set}
        role="radiogroup"
        aria-required="true"
        aria-invalid={problems.paidWith ? true : undefined}
        aria-describedby={problems.paidWith ? method : undefined}
      >
        <legend className="field-label">Paid by</legend>
        <div className={cx(look.seg, look.thirds)}>
          {(Object.keys(PAID_WITH) as PaidWithName[]).map((way) => (
            <label key={way}>
              <input
                type="radio"
                name="paidWith"
                value={way}
                checked={paidWith === way}
                onChange={() => payment.setPaidWith(way)}
              />
              {PAID_WITH[way]}
            </label>
          ))}
        </div>
        {problems.paidWith && (
          <span className={cx('field-error', styles.wrong)} id={method} role="alert">
            {problems.paidWith}
          </span>
        )}
      </fieldset>
      <FormRow>
        {isNumbered(paidWith) && (
          <Field
            label={paidWith === 'CHECK' ? 'Check number' : 'Order number'}
            error={problems.checkNumber}
          >
            <Input
              name="checkNumber"
              autoComplete="off"
              maxLength={40}
              value={payment.number}
              onChange={(event) => payment.setNumber(event.target.value)}
            />
          </Field>
        )}
        <Field
          label="Note"
          error={problems.note}
          className={isNumbered(paidWith) ? undefined : styles.wide}
        >
          <Input name="note" autoComplete="off" maxLength={500} defaultValue={entry?.note ?? ''} />
        </Field>
      </FormRow>
      {adds && (
        <Alert tone="warning">
          Also adds rent for {monthRangeLabel(adds.from, adds.until)}: {formatMoney(adds.cents)}
        </Alert>
      )}
      {children}
    </form>
  );
}

/** The leases to choose from, those that ended last. */
export function LeaseChoice({ payment }: { payment: PaymentDraft }) {
  const { leases, lease } = payment;
  const option = ({ id, label }: PayableChoice) => (
    <option key={id} value={id}>
      {label}
    </option>
  );
  const ended = leases.filter(({ active }) => !active);
  return (
    <Field label="Lease" error={payment.problems.leaseId}>
      <Select
        name="leaseId"
        value={lease?.id ?? ''}
        onChange={(event) => payment.choose(event.target.value)}
        required
      >
        <option value="" disabled>
          Choose a lease
        </option>
        {leases.filter(({ active }) => active).map(option)}
        {ended.length > 0 && <optgroup label="Ended leases">{ended.map(option)}</optgroup>}
      </Select>
    </Field>
  );
}
