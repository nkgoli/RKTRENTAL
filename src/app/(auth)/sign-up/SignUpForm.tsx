'use client';

import { useActionState, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { useChanged } from '@/components/ui/changed';
import {
  COMPANY_LENGTH,
  NAME_LENGTH,
  signUpErrors,
  signUpFields,
  type SignUpErrors,
  type SignUpFields,
  type SignUpState,
} from '@/lib/auth/sign-up-fields';
import styles from '../auth.module.css';
import { signUpAction } from './actions';

const FIELDS: {
  key: keyof SignUpFields;
  label: string;
  optional?: boolean;
  input: React.InputHTMLAttributes<HTMLInputElement>;
}[] = [
  { key: 'name', label: 'Name', input: { autoComplete: 'name', maxLength: NAME_LENGTH } },
  {
    key: 'email',
    label: 'Email address',
    input: { type: 'email', autoComplete: 'email', autoCapitalize: 'none', maxLength: 254 },
  },
  {
    key: 'company',
    label: 'Company',
    optional: true,
    input: { autoComplete: 'organization', maxLength: COMPANY_LENGTH },
  },
];

export function SignUpForm({
  name = '',
  email = '',
  legal,
}: {
  name?: string;
  email?: string;
  legal: { terms?: string; privacy?: string };
}) {
  const [state, action, pending] = useActionState<SignUpState, FormData>(signUpAction, {
    name,
    email,
    company: '',
    attempt: 0,
  });
  /** What the form found itself, until the server has answered. */
  const [found, setFound] = useState<SignUpErrors | null>(null);
  useChanged(state, () => setFound(null));
  const [back, setBack] = useState(0);
  const form = useRef<HTMLFormElement>(null);
  const notice = useRef<HTMLDivElement>(null);
  const sent = state.sent && back !== state.attempt;
  const errors = found ?? state.errors ?? {};
  useEffect(() => {
    if (sent) notice.current?.focus();
    else form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [state, found, sent]);

  if (sent)
    return (
      <div className={styles.form}>
        <div className={styles.confirmation} ref={notice} tabIndex={-1} role="status">
          <h2>Check your inbox</h2>
          {state.mail ? (
            <p>
              Sandbox: the email to <strong>{state.email}</strong> isn’t sent.
            </p>
          ) : (
            <>
              <p>
                We sent a link to <strong>{state.email}</strong>. It works for 24 hours.
              </p>
              <p>Not there? Check spam.</p>
            </>
          )}
        </div>
        {state.mail && (
          <a className="btn btn-primary btn-block" href={state.mail} target="_blank" rel="noopener">
            View email
          </a>
        )}
        <Button variant="ghost" block onClick={() => setBack(state.attempt)}>
          Try another email
        </Button>
      </div>
    );
  const legalLink = (href: string, label: string) => (
    <a href={href} target="_blank" rel="noopener">
      {label}
    </a>
  );
  return (
    <form
      ref={form}
      className={styles.form}
      action={action}
      noValidate
      onSubmit={(event) => {
        const wrong = signUpErrors(signUpFields(new FormData(event.currentTarget)));
        setFound(wrong);
        if (wrong) event.preventDefault();
      }}
    >
      {state.error && (
        <p className={styles.error} role="alert">
          {state.error}
        </p>
      )}
      {FIELDS.map(({ key, label, optional, input }) => (
        <div className={styles.field} key={key}>
          <label htmlFor={key}>
            {label} {optional && <small>optional</small>}
          </label>
          <input
            {...input}
            id={key}
            name={key}
            required={!optional}
            defaultValue={state[key]}
            aria-invalid={Boolean(errors[key])}
            aria-describedby={errors[key] ? `${key}-error` : undefined}
          />
          {errors[key] && (
            <p id={`${key}-error`} className={styles.fieldError}>
              {errors[key]}
            </p>
          )}
        </div>
      ))}
      <Button type="submit" variant="primary" block disabled={pending} aria-busy={pending}>
        {pending ? 'One moment…' : 'Continue'}
      </Button>
      {(legal.terms || legal.privacy) && (
        <p className={styles.legal}>
          By continuing you accept the {legal.terms && legalLink(legal.terms, 'terms of use')}
          {legal.terms && legal.privacy && ' and the '}
          {legal.privacy && legalLink(legal.privacy, 'privacy policy')}.
        </p>
      )}
    </form>
  );
}
