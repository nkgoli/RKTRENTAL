'use client';

import { useActionState, useEffect, useRef, useState } from 'react';
import type { AskState } from '@/app/rent/actions';
import {
  askingOf,
  askingProblems,
  NAME_LENGTH,
  QUESTION_LENGTH,
  TRAP,
  type AskingProblems,
} from '@/lib/listings/ask';
import { Icon } from '../shell/Icons';
import { Alert, Field, Input, Textarea } from '../ui';
import { useChanged } from '../ui/changed';
import styles from './rent.module.css';

const NOTHING: AskState = { name: '', email: '', phone: '', text: '', attempt: 0 };
const FORMS = {
  application: { title: 'Apply', button: 'Email me the link' },
  question: { title: 'Ask a question', button: 'Send' },
} as const;

/** What somebody sends who wants to know more about a home, or to apply for it. */
export function AskForm({
  about,
  action,
  landlord,
  back,
}: {
  about: keyof typeof FORMS;
  /**
   * Knows its home already. Bound in here instead, it would be a new one each time the server draws
   * the form, and a form sent before the page's scripts are there would never get an answer.
   */
  action: (previous: AskState, form: FormData) => Promise<AskState>;
  landlord: string;
  /** The page of the home. */
  back: string;
}) {
  const { title, button } = FORMS[about];
  const [state, send, pending] = useActionState(action, NOTHING);
  /** What the form found itself, until the server has answered. */
  const [found, setFound] = useState<AskingProblems | null>(null);
  useChanged(state, () => setFound(null));
  const form = useRef<HTMLFormElement>(null);
  const notice = useRef<HTMLDivElement>(null);
  const problems = found ?? state.problems ?? {};
  useEffect(() => {
    if (state.sent) notice.current?.focus();
    else form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [state, found]);

  if (state.sent)
    return (
      <div className={styles.sent} ref={notice} tabIndex={-1} role="status">
        <span data-mark={about === 'question' ? 'paid' : 'way'}>
          <Icon name={about === 'question' ? 'check' : 'letter'} size={26} weight={2} />
        </span>
        <h1>{about === 'question' ? 'Question sent' : 'Check your inbox'}</h1>
        {about === 'question' ? (
          <p>
            {landlord} will answer to <strong>{state.email}</strong>.
          </p>
        ) : state.mail ? (
          <p>
            Sandbox: the email to <strong>{state.email}</strong> isn’t sent.
          </p>
        ) : (
          <>
            <p>
              We sent a link to <strong>{state.email}</strong>.
            </p>
            <p>Not there? Check spam.</p>
          </>
        )}
        {state.mail ? (
          <a className="btn btn-primary" href={state.mail} target="_blank" rel="noopener">
            View email
          </a>
        ) : (
          <a className="btn btn-secondary" href={back}>
            Back to the home
          </a>
        )}
      </div>
    );
  return (
    <>
      <h1>{title}</h1>
      <form
        ref={form}
        className={styles.form}
        action={send}
        noValidate
        onSubmit={(event) => {
          const wrong = askingProblems(askingOf(new FormData(event.currentTarget)), about);
          setFound(wrong);
          if (wrong) event.preventDefault();
        }}
      >
        {state.error && <Alert tone="error">{state.error}</Alert>}
        <Field label="Name" error={problems.name}>
          <Input
            name="name"
            autoComplete="name"
            maxLength={NAME_LENGTH}
            defaultValue={state.name}
            required
          />
        </Field>
        <Field label="Email" error={problems.email}>
          <Input
            name="email"
            type="email"
            autoComplete="email"
            autoCapitalize="none"
            maxLength={254}
            defaultValue={state.email}
            required
          />
        </Field>
        {about === 'question' && (
          <>
            <Field label="Phone" optional error={problems.phone}>
              <Input
                name="phone"
                type="tel"
                autoComplete="tel"
                maxLength={40}
                defaultValue={state.phone}
              />
            </Field>
            <Field label="Question" error={problems.text}>
              <Textarea
                name="text"
                rows={5}
                maxLength={QUESTION_LENGTH}
                defaultValue={state.text}
                required
              />
            </Field>
          </>
        )}
        <label className={styles.trap} aria-hidden="true">
          Subject
          <input name={TRAP} tabIndex={-1} autoComplete="off" />
        </label>
        <button
          type="submit"
          className="btn btn-primary"
          disabled={pending}
          aria-busy={pending || undefined}
        >
          {pending ? 'Sending…' : button}
        </button>
      </form>
    </>
  );
}
