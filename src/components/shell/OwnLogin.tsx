'use client';

import { useState } from 'react';
import { SaveDialog } from '@/app/(manager)/leases/SaveDialog';
import {
  askForEmailAction,
  changePasswordAction,
  confirmEmailAction,
} from '@/app/(manager)/own-login';
import type {
  CodeProblems,
  EmailProblems,
  PasswordProblems,
  SavedEmail,
  SentCode,
} from '@/lib/auth/own-login';
import look from '../look/look.module.css';
import { useEntry } from '../look/useEntry';
import { Alert } from '../ui';
import { EmailText } from '../ui/EmailLink';
import { Field, Input, PasswordInput } from '../ui/Forms';
import styles from './own-login.module.css';

const SIGN_AGAIN = 'Leases waiting for signatures have to be sent again.';
const SIGNED_OUT = 'Other devices are signed out.';

/** The email or the password somebody has, among the fields of their details. */
export function OwnLogin({
  label,
  email,
  change,
}: {
  label: 'Email' | 'Password';
  /** Left out for the password: nobody can look at it. */
  email?: string;
  change: () => void;
}) {
  return (
    <div className="field">
      <span className="field-label">{label}</span>
      <div className={styles.own}>
        {email === undefined ? (
          <span aria-hidden="true">••••••••</span>
        ) : (
          <span>
            <EmailText address={email} />
          </span>
        )}
        <button type="button" aria-label={`Change ${label.toLowerCase()}`} onClick={change}>
          Change
        </button>
      </div>
    </div>
  );
}

type Props = {
  /** What they sign in with now. */
  email: string;
  /** They have accounts with other landlords, too. */
  several?: boolean;
  close: () => void;
  done: (words: string) => void;
};

export function ChangePassword({ email, several, close, done }: Props) {
  const { save, ...entry } = useEntry<PasswordProblems>({
    noun: 'password',
    id: null,
    onSave: (_, data) => changePasswordAction(data),
    onSaved: () => done(`Password changed. ${SIGNED_OUT}`),
  });
  return (
    <SaveDialog
      title="Change password"
      size="sm"
      verb="Change password"
      entry={entry}
      save={save}
      close={close}
    >
      {/* For whatever keeps their passwords. */}
      <input type="text" name="username" autoComplete="username" value={email} readOnly hidden />
      <Field label="Current password" error={entry.problems.current}>
        <PasswordInput name="current" autoComplete="current-password" maxLength={1024} />
      </Field>
      <Field
        label="New password"
        hint={`At least 12 characters${several ? '. It counts for all your accounts.' : ''}`}
        error={entry.problems.chosen}
      >
        <PasswordInput name="chosen" autoComplete="new-password" maxLength={128} />
      </Field>
    </SaveDialog>
  );
}

/** First the new email, then the code that was sent there. */
export function ChangeEmail({ email, several, close, done }: Props) {
  const [asked, setAsked] = useState<FormData | null>(null);
  const [sent, setSent] = useState<(SentCode & { again: boolean }) | null>(null);
  const { save: ask, ...first } = useEntry<
    EmailProblems,
    { sent: SentCode } | { saved: SavedEmail }
  >({
    noun: 'email',
    id: null,
    onSave: (_, data) => askForEmailAction(data),
    onSaved: (data, answer) => {
      if ('saved' in answer)
        return done(`Email changed. ${answer.saved.signing ? SIGN_AGAIN : SIGNED_OUT}`);
      // What was wrong before is said no more beside the code.
      first.forget();
      setAsked(data);
      setSent((before) => ({ ...answer.sent, again: before !== null }));
    },
  });
  const { save: confirm, ...second } = useEntry<CodeProblems, { saved: { email: string } }>({
    noun: 'email',
    id: null,
    onSave: (_, data) => confirmEmailAction(sent!.token, data),
    onSaved: () => done(`Email changed. ${SIGNED_OUT}`),
  });
  const typed = (name: string) => String(asked?.get(name) ?? '');

  if (!sent)
    return (
      <SaveDialog
        title="Change email"
        size="sm"
        verb="Continue"
        busy="One moment…"
        entry={first}
        save={ask}
        close={close}
      >
        <Field
          label="New email"
          hint={several ? `Your other accounts keep ${email}.` : undefined}
          error={first.problems.email}
        >
          <Input
            name="email"
            type="email"
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={254}
            defaultValue={typed('email')}
            // Back from the code. When it opens, the dialog does this.
            autoFocus={asked !== null}
          />
        </Field>
        <Field label="Your password" error={first.problems.password}>
          <PasswordInput
            name="password"
            autoComplete="current-password"
            maxLength={1024}
            defaultValue={typed('password')}
          />
        </Field>
      </SaveDialog>
    );
  const pending = first.pending || second.pending;
  // Another code couldn't be sent.
  const message = first.problems.email ?? first.problems.password ?? first.message;
  return (
    <SaveDialog
      title="Change email"
      size="sm"
      verb="Change email"
      busy={first.pending ? 'One moment…' : undefined}
      entry={{ ...second, pending, message: message || second.message }}
      save={(data) => {
        first.forget();
        confirm(data);
      }}
      close={close}
    >
      {sent.signing && <Alert tone="warning">{SIGN_AGAIN}</Alert>}
      <Field
        label="Code"
        hint={
          sent.code
            ? `Sandbox: not sent to ${sent.email}. The code is ${sent.code}.`
            : `Sent ${sent.again ? 'again ' : ''}to ${sent.email}`
        }
        error={second.problems.code}
      >
        <Input
          key={sent.token}
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={20}
          autoFocus
        />
      </Field>
      <p className={styles.instead}>
        <button
          type="button"
          className={look.text}
          disabled={pending}
          onClick={() => {
            second.forget();
            ask(asked!);
          }}
        >
          Send again
        </button>
        <button
          type="button"
          className={look.text}
          disabled={pending}
          onClick={() => {
            first.forget();
            second.forget();
            setSent(null);
          }}
        >
          Use another email
        </button>
      </p>
    </SaveDialog>
  );
}
