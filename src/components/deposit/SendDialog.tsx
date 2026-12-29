'use client';

import { useId, useState } from 'react';
import type { SendingProblems } from '@/lib/deposits/core';
import type { DepositView } from '@/lib/deposits/load';
import { listText } from '@/lib/lease-create/format';
import type { PaidWithName } from '@/lib/ledger';
import { formatMoney, isNumbered } from '@/lib/ledger/statement';
import { localToday } from '@/lib/local-day';
import { useEntry } from '../look/useEntry';
import { PaidWith } from '../payments/PaidWith';
import { Alert, Button, Check, Dialog, Field, FormRow, Input } from '../ui';
import { sendStatementAction } from './actions';
import styles from './deposit.module.css';

/**
 * The last look before it is sent: who gets the statement how, and how the money goes back. One that
 * went out some other way is only written down.
 */
export function SendDialog({
  view,
  reload,
  onSent,
  onClose,
}: {
  view: DepositView;
  reload: () => Promise<void>;
  onSent: (emailed: boolean) => Promise<void>;
  onClose: () => void;
}) {
  const formId = useId();
  const [today] = useState(() => localToday());
  const [way, setWay] = useState<PaidWithName | null>(null);
  const [wanted, setWanted] = useState(true);
  const [sentOn, setSentOn] = useState(today);
  /** Until somebody says otherwise, it is paid the day it is sent. */
  const [paidOn, setPaidOn] = useState<string | null>(null);
  const { statement, leaseId, seen, byEmail } = view;
  const { back, short, tenants } = statement;
  const email = wanted && byEmail.length > 0;
  const letter = email
    ? view.letter
    : sentOn < today
      ? null
      : { how: view.letter?.how ?? 'By mail', to: tenants };
  const { form, problems, message, pending, save } = useEntry<SendingProblems>({
    noun: 'statement',
    id: null,
    onSave: async (_, data) => {
      // Only another day than the one it is written down on says anything.
      if (data.get('sentOn') === today) data.delete('sentOn');
      const answer = await sendStatementAction(leaseId, seen, data);
      // Whatever it was, they see how it stands now before they try again.
      if ('problems' in answer && answer.message) await reload();
      return answer;
    },
    onSaved: () => void onSent(email),
  });
  return (
    <Dialog
      open
      onClose={onClose}
      title="Send the statement?"
      size="sm"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" form={formId} variant="primary" disabled={pending}>
            {email ? (pending ? 'Sending…' : 'Send') : pending ? 'Saving…' : 'Mark as sent'}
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
          save(new FormData(event.currentTarget));
        }}
      >
        {message && <Alert tone="error">{message}</Alert>}
        <dl className={styles.last}>
          <div>
            <dt>{short ? 'Still owed' : 'To return'}</dt>
            <dd>
              <b>{formatMoney(short || back)}</b>
            </dd>
          </div>
          {letter && (
            <div>
              <dt>{letter.how}</dt>
              <dd>{letter.to.join(', ')}</dd>
            </div>
          )}
        </dl>
        {byEmail.length > 0 && (
          <Check
            name="email"
            label={`Email ${listText(byEmail.map(({ name }) => name))}`}
            checked={wanted}
            onChange={(event) => setWanted(event.target.checked)}
          />
        )}
        {!email && (
          <Field label="Sent on" error={problems.sentOn}>
            <Input
              name="sentOn"
              type="date"
              max={today}
              value={sentOn}
              onChange={(event) => setSentOn(event.target.value)}
              required
            />
          </Field>
        )}
        {back > 0 && (
          <>
            <PaidWith label="Paid with" chosen={way} choose={setWay} problem={problems.paidWith} />
            <FormRow>
              <Field label="Paid on" error={problems.date}>
                <Input
                  name="date"
                  type="date"
                  max={today}
                  value={paidOn ?? (email ? today : sentOn)}
                  onChange={(event) => setPaidOn(event.target.value)}
                  required
                />
              </Field>
              {isNumbered(way) && (
                <Field
                  label={way === 'CHECK' ? 'Check number' : 'Order number'}
                  error={problems.checkNumber}
                >
                  <Input name="checkNumber" autoComplete="off" maxLength={40} />
                </Field>
              )}
            </FormRow>
          </>
        )}
      </form>
    </Dialog>
  );
}
