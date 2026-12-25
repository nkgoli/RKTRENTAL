'use client';

import Link from 'next/link';
import { useActionState, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { useEarly } from '@/components/ui/early';
import { passwordProblem } from '@/lib/auth/recovery-fields';
import { ENTER_PASSWORD } from '@/lib/auth/sign-in';
import styles from './auth.module.css';
import type { PasswordState } from './enter';

/** The first password. One field is enough: it can be shown, and a wrong one can be reset. */
export function PasswordForm({
  open,
  token,
  email,
  known,
  lease,
  submit,
  again,
}: {
  open: (previous: PasswordState, form: FormData) => Promise<PasswordState>;
  token: string;
  email: string;
  /** They have a password for this email, and enter it in place of choosing one. */
  known: boolean;
  /** The lease they were asked to sign, to go on to. */
  lease?: string;
  submit: string;
  /** Where they get another link, once this one has died. */
  again: { label: string; href: string };
}) {
  const [state, action, pending] = useActionState<PasswordState, FormData>(open, { attempt: 0 });
  const [password, setPassword] = useState('');
  const [visible, setVisible] = useState(false);
  const [checked, setChecked] = useState<string>();
  const form = useRef<HTMLFormElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const alert = useRef<HTMLParagraphElement>(null);
  const problem = checked ?? state.password;
  const check = (typed: string) =>
    known ? (typed ? undefined : ENTER_PASSWORD) : passwordProblem(typed);
  useEffect(() => {
    if (state.error) alert.current?.focus();
    else if (state.password) field.current?.focus();
  }, [state]);
  useEarly(form, (early) => setPassword(String(early.get('password'))));

  return (
    <form
      ref={form}
      className={styles.form}
      action={action}
      noValidate
      onSubmit={(event) => {
        const found = check(password);
        setChecked(found);
        if (!found) return;
        event.preventDefault();
        field.current?.focus();
      }}
    >
      <input type="hidden" name="token" value={token} />
      {lease && <input type="hidden" name="lease" value={lease} />}
      {known && <input type="hidden" name="known" value="1" />}
      {state.error && (
        <p className={styles.error} role="alert" tabIndex={-1} ref={alert}>
          {state.error} {state.stale && <Link href={again.href}>{again.label}</Link>}
        </p>
      )}
      <div className={styles.field}>
        <label htmlFor="email">Email</label>
        {/* Password managers save the two together. */}
        <input
          id="email"
          name="email"
          type="email"
          autoComplete="username"
          value={email}
          readOnly
          tabIndex={-1}
        />
      </div>
      <div className={styles.field}>
        <div className={styles.labelRow}>
          <label htmlFor="password">{known ? 'Your password' : 'Choose a password'}</label>
          {known && <Link href="/recover">Forgot password?</Link>}
        </div>
        <div className={styles.password}>
          <input
            ref={field}
            id="password"
            name="password"
            type={visible ? 'text' : 'password'}
            autoComplete={known ? 'current-password' : 'new-password'}
            autoCapitalize="none"
            spellCheck={false}
            required
            minLength={known ? undefined : 12}
            maxLength={known ? 1024 : 128}
            value={password}
            onChange={(event) => {
              setPassword(event.target.value);
              if (checked) setChecked(check(event.target.value));
            }}
            aria-invalid={Boolean(problem)}
            aria-describedby="password-hint"
          />
          <button
            className={styles.reveal}
            type="button"
            aria-label={visible ? 'Hide characters' : 'Show characters'}
            aria-controls="password"
            aria-pressed={visible}
            onClick={() => setVisible(!visible)}
          >
            {visible ? 'Hide' : 'Show'}
          </button>
        </div>
        <p id="password-hint" className={problem ? styles.fieldError : styles.inputHint}>
          {problem ?? (known ? 'You already have one for this email' : 'At least 12 characters')}
        </p>
      </div>
      <Button type="submit" variant="primary" block disabled={pending} aria-busy={pending}>
        {pending ? 'One moment…' : submit}
      </Button>
    </form>
  );
}
