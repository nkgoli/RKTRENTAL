'use client';

import { useEffect, useRef, useState } from 'react';
import type { ApplicantFacts } from '@/lib/applications/invitation-policy';
import look from '../look/look.module.css';
import { Alert, Check, Field, Input } from '../ui';

type Answer = { submitted?: boolean; error?: string; field?: string };
const FAILED = 'That didn’t work. Try again.';

/** What somebody tells about themselves to apply for a home. */
export function ApplicantForm({
  token,
  name,
  email,
  draft,
}: {
  token: string;
  name: string;
  email: string;
  /** What they saved before. */
  draft: Partial<ApplicantFacts>;
}) {
  const form = useRef<HTMLFormElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Answer>({});
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [problem]);
  const about = (field: string) => (problem.field === field ? problem.error : undefined);

  const send = async (intent: 'save' | 'submit') => {
    if (busy) return;
    const data = new FormData(form.current!);
    const text = (field: string) => String(data.get(field) ?? '');
    setBusy(true);
    setProblem({});
    setSaved(false);
    try {
      const response = await fetch('/api/applications/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token,
          intent,
          fullName: text('fullName'),
          phone: text('phone'),
          monthlyIncome: text('monthlyIncome'),
          moveInDate: text('moveInDate'),
          confirmed: data.has('confirmed'),
        }),
      });
      const answer: Answer = await response.json();
      if (answer.submitted) return window.location.reload();
      if (response.ok) setSaved(true);
      else setProblem(answer.error ? answer : { error: FAILED });
    } catch {
      setProblem({ error: FAILED });
    }
    setBusy(false);
  };

  return (
    <form
      ref={form}
      className={look.form}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        send('submit');
      }}
    >
      {problem.error && !problem.field && <Alert tone="error">{problem.error}</Alert>}
      {saved && <Alert tone="success">Draft saved. This link opens it again.</Alert>}
      <Field label="Full name" error={about('fullName')}>
        <Input name="fullName" autoComplete="name" maxLength={120} defaultValue={name} required />
      </Field>
      <Field label="Email" hint="Wrong address? Ask the property manager.">
        <Input type="email" value={email} readOnly />
      </Field>
      <div className={look.two}>
        <Field label="Phone" error={about('phone')}>
          <Input
            name="phone"
            type="tel"
            autoComplete="tel"
            maxLength={40}
            defaultValue={draft.phone}
            required
          />
        </Field>
        <Field label="Moving in" error={about('moveInDate')}>
          <Input name="moveInDate" type="date" defaultValue={draft.moveInDate} required />
        </Field>
      </div>
      <Field label="Monthly income before taxes" error={about('monthlyIncome')}>
        <Input
          name="monthlyIncome"
          inputMode="decimal"
          autoComplete="off"
          maxLength={20}
          placeholder="5,200"
          defaultValue={draft.monthlyIncome}
          required
        />
      </Field>
      <div>
        <Check
          name="confirmed"
          required
          label="These details are accurate"
          aria-invalid={about('confirmed') ? true : undefined}
        />
        {about('confirmed') && (
          <span className="field-error" role="alert">
            {about('confirmed')}
          </span>
        )}
      </div>
      <p className={`${look.mute} ${look.small}`}>
        Applying doesn’t allow a credit or background check. You would be asked first.
      </p>
      <div className={look.end}>
        <button
          type="button"
          className="btn btn-secondary"
          disabled={busy}
          onClick={() => send('save')}
        >
          Save draft
        </button>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? 'Sending…' : 'Apply'}
        </button>
      </div>
    </form>
  );
}
