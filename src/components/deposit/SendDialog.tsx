'use client';

import { useId, useState } from 'react';
import type { PaidProblems } from '@/lib/deposits/core';
import type { DepositView } from '@/lib/deposits/load';
import type { PaidWithName } from '@/lib/ledger';
import { formatMoney, isNumbered } from '@/lib/ledger/statement';
import { localToday } from '@/lib/local-day';
import { useEntry } from '../look/useEntry';
import { PaidWith } from '../payments/PaidWith';
import { Alert, Button, Dialog, Field, FormRow, Input } from '../ui';
import { sendStatementAction } from './actions';
import styles from './deposit.module.css';

/** The last look before it is sent: how the money goes back, and who gets the statement how. */
export function SendDialog({
  view,
  reload,
  onSent,
  onClose,
}: {
  view: DepositView;
  reload: () => Promise<void>;
  onSent: () => Promise<void>;
  onClose: () => void;
}) {
  const formId = useId();
  const [today] = useState(() => localToday());
  const [way, setWay] = useState<PaidWithName | null>(null);
  const { statement, leaseId, seen, byEmail, letter } = view;
  const { back, short } = statement;
  const { form, problems, message, pending, save } = useEntry<PaidProblems>({
    noun: 'statement',
    id: null,
    onSave: async (_, data) => {
      const answer = await sendStatementAction(leaseId, seen, data);
      // Whatever it was, they see how it stands now before they try again.
      if ('problems' in answer && answer.message) await reload();
      return answer;
    },
    onSaved: () => void onSent(),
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
            {pending ? 'Sending…' : 'Send'}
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
          {byEmail.length > 0 && (
            <div>
              <dt>By email</dt>
              <dd>{byEmail.map(({ name }) => name).join(', ')}</dd>
            </div>
          )}
          {letter && (
            <div>
              <dt>{letter.how}</dt>
              <dd>{letter.to.join(', ')}</dd>
            </div>
          )}
        </dl>
        {back > 0 && (
          <>
            <PaidWith label="Paid with" chosen={way} choose={setWay} problem={problems.paidWith} />
            <FormRow>
              <Field label="Date" error={problems.date}>
                <Input name="date" type="date" max={today} defaultValue={today} required />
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
