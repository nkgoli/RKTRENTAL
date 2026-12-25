'use client';

import Link from 'next/link';
import { useActionState, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { useEarly } from '@/components/ui/early';
import { passwordProblem } from '@/lib/auth/recovery-fields';
import { chooseFirstPasswordAction, type WelcomeState } from './actions';
import styles from '../../auth.module.css';

/** The first password. One field is enough: it can be shown, and a wrong one can be reset. */
export function WelcomeForm({
  token,
  email,
  lease,
}: {
  token: string;
  email: string;
  /** The lease they were asked to sign, to go on to. */
  lease?: string;
}) {
  const [state, action, pending] = useActionState<WelcomeState, FormData>(
    chooseFirstPasswordAction,
    { attempt: 0 },
  );
  const [password, setPassword] = useState('');
  const [visible, setVisible] = useState(false);
  const [checked, setChecked] = useState<string>();
  const form = useRef<HTMLFormElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const alert = useRef<HTMLParagraphElement>(null);
  const problem = checked ?? state.password;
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
        const found = passwordProblem(password);
        setChecked(found);
        if (!found) return;
        event.preventDefault();
        field.current?.focus();
      }}
    >
      <input type="hidden" name="token" value={token} />
      {lease && <input type="hidden" name="lease" value={lease} />}
      {state.error && (
        <p className={styles.error} role="alert" tabIndex={-1} ref={alert}>
          {state.error} {state.stale && <Link href="/recover">Get a new link</Link>}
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
        <label htmlFor="password">Choose a password</label>
        <div className={styles.password}>
          <input
            ref={field}
            id="password"
            name="password"
            type={visible ? 'text' : 'password'}
            autoComplete="new-password"
            autoCapitalize="none"
            spellCheck={false}
            required
            minLength={12}
            maxLength={128}
            value={password}
            onChange={(event) => {
              setPassword(event.target.value);
              if (checked) setChecked(passwordProblem(event.target.value));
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
          {problem ?? 'At least 12 characters'}
        </p>
      </div>
      <Button type="submit" variant="primary" block disabled={pending} aria-busy={pending}>
        {pending ? 'One moment…' : lease ? 'Continue to the lease' : 'Continue'}
      </Button>
    </form>
  );
}
