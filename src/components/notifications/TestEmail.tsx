'use client';

import { useState, useTransition, type ReactNode } from 'react';
import { testEmailAction, type TestEmailState } from '@/app/(manager)/integrations/actions';
import { MailNote } from '@/components/mail/MailNote';
import { Button, cx } from '@/components/ui';
import { mailProblem } from '@/lib/mail/status';
import styles from './Reminders.module.css';

/** Sends whoever presses it an email of their own and says what became of it. */
export function TestEmail({ children }: { children: ReactNode }) {
  const [{ mail, to, message }, setResult] = useState<TestEmailState>({});
  const [pending, start] = useTransition();
  const problem = message ?? (mail && mailProblem(mail, to ?? 'you'));
  const send = () =>
    start(async () => {
      setResult({});
      try {
        setResult(await testEmailAction());
      } catch {
        setResult({ message: 'The email could not be sent. Try again.' });
      }
    });
  return (
    <>
      <span className={styles.channelEnd}>
        <Button type="button" variant="secondary" size="sm" disabled={pending} onClick={send}>
          {pending ? 'Sending…' : 'Send test email'}
        </Button>
        {children}
      </span>
      <p className={cx(styles.channelResult, problem && styles.channelError)} role="status">
        {problem ??
          (mail && (mail.state === 'kept' ? <MailNote mail={mail} name="you" /> : `Sent to ${to}`))}
      </p>
    </>
  );
}
