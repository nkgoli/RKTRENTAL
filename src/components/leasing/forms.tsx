'use client';

import { useState, type ReactNode } from 'react';
import { SaveDialog } from '@/app/(manager)/leases/SaveDialog';
import {
  inviteAction,
  saveApplicationAction,
  saveReportAction,
  saveRulesAction,
  sendOfferAction,
  withdrawOfferAction,
  type InviteField,
  type OfferField,
  type Refused,
  type ReportField,
  type RuleField,
} from '@/app/(manager)/leasing/actions';
import type { ApplicationField } from '@/lib/applications/fields';
import { monthEnd, shortDay } from '@/lib/homes/look';
import type { HomeLease, Offer } from '@/lib/homes/types';
import { endOptionDates } from '@/lib/lease-create/validation';
import type { SamePerson } from '@/lib/leasing/applicants';
import type { OfferMails } from '@/lib/leasing/offers';
import type { Applicant, Rules } from '@/lib/leasing/types';
import { newId } from '@/lib/new-id';
import { initials } from '@/lib/properties/format';
import { ApplicationFields } from '../applications/ApplicationFields';
import { ReportFields } from '../applications/ReportFields';
import look from '../look/look.module.css';
import { useEntry } from '../look/useEntry';
import { Alert, Check, Field, Input, useToast } from '../ui';
import styles from './leasing.module.css';

type Answered<Field extends string, Saved = { saved: true }> = Promise<Saved | Refused<Field>>;

/** On a button that was pressed: "Sending…" */
const under = (verb: string) =>
  verb.startsWith('Send') ? 'Sending…' : verb === 'Publish' ? 'Publishing…' : 'Saving…';

/** A form inside the panel. */
export function SaveForm<Name extends string, Saved extends object = { saved: true }>({
  noun,
  title,
  verb,
  busy = false,
  onSave,
  onSaved,
  cancel,
  beside,
  children,
}: {
  /** What it is, in lower case: "offer". */
  noun: string;
  title?: string;
  /** On its button. */
  verb: string;
  /** Something has to be done first. */
  busy?: boolean;
  onSave: (data: FormData) => Answered<Name, Saved>;
  onSaved: (saved: Saved) => void;
  /** For a form that was opened. */
  cancel?: () => void;
  /** At the other end of its buttons. */
  beside?: ReactNode;
  children: (problems: Partial<Record<Name, string>>) => ReactNode;
}) {
  const { form, problems, message, pending, save } = useEntry<Partial<Record<Name, string>>, Saved>(
    {
      noun,
      id: null,
      onSave: (_, data) => onSave(data),
      onSaved: (_, saved) => onSaved(saved),
    },
  );
  return (
    <form
      ref={form}
      className={look.form}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        save(new FormData(event.currentTarget));
      }}
    >
      {title && <h2>{title}</h2>}
      {message && <Alert tone="error">{message}</Alert>}
      {children(problems)}
      <div className={look.end}>
        {beside}
        {cancel && (
          <button type="button" className="btn btn-secondary" onClick={cancel}>
            Cancel
          </button>
        )}
        <button type="submit" className="btn btn-primary" disabled={pending || busy}>
          {pending ? under(verb) : verb}
        </button>
      </div>
    </form>
  );
}

type Opened = { done: () => void; cancel: () => void };

/** Asks somebody by email to apply for a home. */
export function InviteForm({
  unit,
  person,
  unavailable,
  done,
  cancel,
}: Opened & {
  unit: string;
  /** Somebody who is known already. */
  person?: { name: string; email: string };
  /** Why nobody can be invited. */
  unavailable: string;
}) {
  const toast = useToast();
  // A second click sends no second email.
  const [key] = useState(newId);
  if (unavailable)
    return (
      <div className={look.form}>
        <h2>Invite to apply</h2>
        <Alert tone="warning">{unavailable}</Alert>
        <div className={look.end}>
          <button type="button" className="btn btn-secondary" onClick={cancel}>
            Back
          </button>
        </div>
      </div>
    );
  return (
    <SaveForm<InviteField, { saved: true; id: string; mail: 'sent' | 'test' | 'none' }>
      noun="invitation"
      title="Invite to apply"
      verb="Send invitation"
      onSave={(data) => inviteAction(unit, key, data)}
      onSaved={({ id, mail }) => {
        toast.success(
          mail === 'sent'
            ? 'Invitation sent'
            : mail === 'test'
              ? 'Invitation recorded, not sent'
              : 'Invitation saved, not sent',
          // Its link can be copied there.
          mail === 'sent' ? undefined : { label: 'Open', href: `/applications/invitations/${id}` },
        );
        done();
      }}
      cancel={cancel}
    >
      {(problems) => (
        <>
          <Field label="Full name" error={problems.name}>
            <Input
              name="name"
              autoComplete="off"
              maxLength={120}
              defaultValue={person?.name}
              required
            />
          </Field>
          <Field label="Email" error={problems.email}>
            <Input
              name="email"
              type="email"
              autoComplete="off"
              maxLength={254}
              defaultValue={person?.email}
              required
            />
          </Field>
        </>
      )}
    </SaveForm>
  );
}

/** Enters an application for a home that came on paper or by phone. */
export function ApplicationForm({
  unit,
  view,
  done,
  cancel,
}: Opened & {
  unit: string;
  /** Where an applicant is shown. */
  view: (applicant: string) => string;
}) {
  const toast = useToast();
  return (
    <SaveForm<ApplicationField, { saved: true; id: string }>
      noun="application"
      title="Add application"
      verb="Add application"
      onSave={(data) => saveApplicationAction(null, data)}
      onSaved={({ id }) => {
        toast.success('Application added', { label: 'View', href: view(id) });
        done();
      }}
      cancel={cancel}
    >
      {(problems) => (
        <ApplicationFields entry={null} problems={problems}>
          <input type="hidden" name="home" value={unit} />
        </ApplicationFields>
      )}
    </SaveForm>
  );
}

/** What every applicant is measured by. */
export function RulesForm({ rules, done, cancel }: Opened & { rules: Rules }) {
  return (
    <SaveForm<RuleField>
      noun="rules"
      title="Your rules"
      verb="Save"
      onSave={saveRulesAction}
      onSaved={done}
      cancel={cancel}
    >
      {(problems) => (
        <div className={look.two}>
          <Field label="Lowest income" error={problems.income} className={styles.times}>
            <Input
              name="income"
              inputMode="decimal"
              autoComplete="off"
              placeholder="3"
              defaultValue={rules.incomeTimes ?? ''}
            />
          </Field>
          <Field label="Lowest credit score" error={problems.credit}>
            <Input
              name="credit"
              inputMode="numeric"
              autoComplete="off"
              placeholder="650"
              defaultValue={rules.credit ?? ''}
            />
          </Field>
        </div>
      )}
    </SaveForm>
  );
}

/** A screening report that was made outside the app. */
export function ReportForm({ applicant, done, cancel }: Opened & { applicant: Applicant }) {
  const toast = useToast();
  return (
    <SaveForm<ReportField>
      noun="report"
      title={`Report on ${applicant.name}`}
      verb="Save report"
      onSave={(data) => saveReportAction(applicant.id, data)}
      onSaved={() => {
        toast.success('Report saved');
        done();
      }}
      cancel={cancel}
    >
      {(problems) => (
        <ReportFields
          facts={applicant}
          asks={applicant.stage === 'awaiting-consent'}
          problems={problems}
        />
      )}
    </SaveForm>
  );
}

/** The terms of a new lease for those who live there. */
export function OfferForm({
  lease,
  names,
  free,
  today,
  rent,
  setRent,
  sent,
  cancel,
  beside,
}: {
  lease: HomeLease;
  /** Those who live there. */
  names: string;
  /** The first day after their lease. */
  free: string | null;
  today: string;
  /** As it is typed: the market is measured by it at once. */
  rent: string;
  setRent: (rent: string) => void;
  sent: (mails: OfferMails) => void;
  cancel?: () => void;
  beside?: ReactNode;
}) {
  // A year, unless they were offered another day before.
  const until = lease.offer?.until ?? (free ? endOptionDates(free).fullYear : monthEnd(today, 12));
  // One that was made in person is only written down.
  const [emailed, setEmailed] = useState(true);
  return (
    <SaveForm<OfferField, { saved: true; mails: OfferMails }>
      noun="offer"
      verb={emailed ? 'Send offer' : 'Save offer'}
      onSave={(data) => sendOfferAction(lease.id, data)}
      onSaved={({ mails }) => sent(mails)}
      cancel={cancel}
      beside={beside}
    >
      {(problems) => (
        <>
          <div className={look.two}>
            <Field label="New rent" error={problems.rent}>
              <Input
                name="rent"
                inputMode="decimal"
                autoComplete="off"
                value={rent}
                onChange={({ target }) => setRent(target.value)}
                required
              />
            </Field>
            <Field label="Until" error={problems.until}>
              <Input name="until" type="date" defaultValue={until} required />
            </Field>
          </div>
          <Check
            name="email"
            label={`Email ${names}`}
            checked={emailed}
            onChange={({ target }) => setEmailed(target.checked)}
          />
        </>
      )}
    </SaveForm>
  );
}

/** Asks before an offer is taken back, and whether they are to be told. */
export function WithdrawOffer({
  offer: { id, answer, answered },
  names,
  today,
  done,
  close,
}: {
  offer: Offer;
  names: string;
  today: string;
  done: (mails: OfferMails) => unknown;
  close: () => void;
}) {
  const { save, ...entry } = useEntry<object, { saved: true; mails: OfferMails }>({
    noun: 'offer',
    id,
    onSave: async (_, data) => {
      try {
        return await withdrawOfferAction(id, answer, data);
      } catch {
        return { problems: {}, message: 'The offer could not be withdrawn. Try again.' };
      }
    },
    onSaved: (_, { mails }) => done(mails),
  });
  return (
    <SaveDialog
      title="Withdraw the offer?"
      description={answer === 'agreed' ? `They agreed ${shortDay(answered!, today)}.` : undefined}
      size="sm"
      verb="Withdraw offer"
      busy="Withdrawing…"
      tone="danger"
      entry={entry}
      save={save}
      close={close}
    >
      <Check name="email" label={`Email ${names}`} defaultChecked={answer !== 'declined'} />
    </SaveDialog>
  );
}

/** An applicant has the email address of a tenant. Only the manager knows whether it is them. */
export function SamePersonForm({
  person: { name, tenant },
  busy,
  yes,
  cancel,
}: {
  person: SamePerson;
  busy: boolean;
  yes: () => void;
  cancel: () => void;
}) {
  return (
    <form
      className={look.form}
      onSubmit={(event) => {
        event.preventDefault();
        yes();
      }}
    >
      <h2>{`Is ${name} this tenant?`}</h2>
      <div className={look.person}>
        <span className={look.face} aria-hidden="true">
          {initials(tenant.name)}
        </span>
        <span>
          <b>
            <a href={`/tenants/${tenant.id}`}>{tenant.name}</a>
          </b>
          <small>{[tenant.email, tenant.phone].filter(Boolean).join(' · ')}</small>
        </span>
      </div>
      <div className={look.end}>
        <button type="button" className="btn btn-secondary" onClick={cancel}>
          Cancel
        </button>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          Yes, same person
        </button>
      </div>
    </form>
  );
}
