'use client';

import { useId, useState } from 'react';
import {
  declineAction,
  declineFormAction,
  type DeclineForm,
} from '@/app/(manager)/leasing/actions';
import type { OfferMails } from '@/lib/leasing/offers';
import { adWarnings } from '@/lib/listings/fair';
import { signedBy } from '@/lib/mail/layout';
import type { Declining } from '@/lib/screening/decline';
import {
  declineMail,
  explainsScore,
  MAX_OTHER,
  REASONS,
  type Company,
  type DeclineProblems,
  type Letter as Written,
  type Reason,
} from '@/lib/screening/letter';
import look from '../look/look.module.css';
import { useEntry } from '../look/useEntry';
import { Alert, Button, Check, Dialog, Field, FormRow, Input, Textarea, useToast } from '../ui';
import styles from './decline.module.css';
import { Letter } from './Letter';

const FAILED = 'That could not be done. Try again.';

/** Asks why applicants are declined, and declines them. */
export function useDecline({
  reload,
  letter,
}: {
  /** Shows how it stands now. */
  reload: () => unknown;
  /** Where the letter to somebody can be read afterwards. */
  letter?: (id: string) => string;
}) {
  const toast = useToast();
  /** Whose letters are on their way here. */
  const [declining, setDeclining] = useState<string[]>([]);
  const [form, setForm] = useState<DeclineForm | null>(null);
  const decline = async (ids: string[]) => {
    if (declining.length) return;
    setDeclining(ids);
    try {
      const answer = await declineFormAction(ids);
      if (!('problems' in answer)) return setForm(answer);
      // Somebody else was quicker.
      toast.error(answer.message ?? FAILED);
      await reload();
    } catch {
      toast.error(FAILED);
    } finally {
      setDeclining([]);
    }
  };
  const declined = ({ people }: DeclineForm, { sent, test, problems }: OfferMails) => {
    setForm(null);
    toast.success(
      !sent.length ? 'Declined' : test ? 'Declined, email not sent' : 'Declined and emailed',
      letter && people.length === 1 ? { label: 'View', href: letter(people[0].id) } : undefined,
    );
    for (const problem of problems) toast.error(problem);
    return reload();
  };
  return {
    declining,
    decline,
    dialog: form && (
      <DeclineDialog
        form={form}
        close={() => setForm(null)}
        done={(mails) => declined(form, mails)}
        reload={reload}
      />
    ),
  };
}

const NOBODY: Company = { name: '', address: '', phone: '' };

/** Why somebody doesn't get the home. Their letter writes itself beside it. */
export function DeclineDialog({
  form: { people, sender, noMail },
  done,
  close,
  reload,
}: {
  form: DeclineForm;
  done: (mails: OfferMails) => unknown;
  close: () => void;
  reload: () => unknown;
}) {
  const id = useId();
  const one = people.length === 1;
  const [shown, setShown] = useState(people[0]);
  const { score } = people[0].letter;
  const [reasons, setReasons] = useState<Reason[]>(one ? people[0].letter.reasons : ['rented']);
  const [other, setOther] = useState('');
  // The same for everybody whose report the landlord got themselves.
  const asked = people.find(({ asks }) => asks);
  const known = asked?.letter.company ?? null;
  const [company, setCompany] = useState(known ?? NOBODY);
  const [named, setNamed] = useState(true);
  const [scale, setScale] = useState({
    on: score?.on ?? '',
    low: String(score?.low ?? ''),
    high: String(score?.high ?? ''),
    factors: score?.factors.join('\n') ?? '',
  });
  const unsent = people.some(({ email }) => email) ? noMail : 'No email address.';
  const [mails, setMails] = useState(!unsent);

  /** What somebody would read as it is filled in now. */
  const written = ({ letter, asks }: Declining): Written => ({
    ...letter,
    reasons,
    other,
    company: !asks ? letter.company : named ? company : null,
    score: letter.score && {
      points: letter.score.points,
      on: scale.on,
      low: Number(scale.low),
      high: Number(scale.high),
      factors: scale.factors.split('\n').filter((line) => line.trim()),
    },
  });
  const { form, problems, message, pending, save } = useEntry<
    DeclineProblems,
    { saved: true; mails: OfferMails }
  >({
    noun: 'decision',
    id: null,
    onSave: async (_, data) => {
      const answer = await declineAction(
        people.map((person) => person.id),
        data,
      );
      if ('problems' in answer && answer.message) void reload();
      return answer;
    },
    onSaved: (_, saved) => done(saved.mails),
  });
  const about = (field: keyof Company) => ({
    name: field,
    value: company[field],
    autoComplete: 'off',
    onChange: ({ target }: { target: { value: string } }) =>
      setCompany((now) => ({ ...now, [field]: target.value })),
  });
  const of = (field: keyof typeof scale) => ({
    name: field,
    value: scale[field],
    autoComplete: 'off',
    onChange: ({ target }: { target: { value: string } }) =>
      setScale((now) => ({ ...now, [field]: target.value })),
  });
  const warnings = reasons.includes('other') ? adWarnings(other) : [];

  return (
    <Dialog
      open
      onClose={close}
      className={styles.dialog}
      title={one ? `Decline ${shown.letter.to}` : `Decline ${people.length} applicants`}
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button type="submit" form={id} variant="primary" disabled={pending || !reasons.length}>
            {pending ? 'Declining…' : mails ? 'Decline and email' : 'Decline'}
          </Button>
        </>
      }
    >
      <form
        id={id}
        ref={form}
        className={styles.form}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          save(new FormData(event.currentTarget));
        }}
      >
        <div className={styles.fields}>
          {message && <Alert tone="error">{message}</Alert>}
          {!one && (
            <div className={look.chips} role="group" aria-label="Letters">
              {people.map((person, index) => (
                <button
                  key={person.id}
                  type="button"
                  className={look.chip}
                  aria-pressed={person === shown}
                  data-autofocus={index === 0 || undefined}
                  onClick={() => setShown(person)}
                >
                  {person.letter.to}
                </button>
              ))}
            </div>
          )}
          {one && (
            <div className={styles.group}>
              <Reasons chosen={reasons} choose={setReasons} />
              {reasons.includes('other') && (
                <Field
                  label="Reason"
                  hint={warnings.join(' ')}
                  error={problems.other}
                  className={warnings.length ? styles.warned : undefined}
                >
                  <Input
                    name="other"
                    autoComplete="off"
                    maxLength={MAX_OTHER}
                    value={other}
                    onChange={({ target }) => setOther(target.value)}
                  />
                </Field>
              )}
            </div>
          )}
          {reasons.map((reason) => (
            <input key={reason} type="hidden" name="reason" value={reason} />
          ))}
          {problems.reasons && (
            <span className="field-error" role="alert">
              {problems.reasons}
            </span>
          )}
          {asked && (
            <div className={styles.group}>
              <Check
                name="company"
                label="Report by a screening company"
                checked={named}
                onChange={({ target }) => setNamed(target.checked)}
              />
              {named && (
                <CompanyFields known={known} company={company} about={about} problems={problems} />
              )}
            </div>
          )}
          {one && explainsScore(written(shown)) && (
            <div className={styles.group}>
              <h3>Credit score {score?.points}</h3>
              <div className={styles.scale}>
                <Field label="Date" error={problems.on}>
                  <Input type="date" {...of('on')} />
                </Field>
                <Field label="Lowest" error={problems.range}>
                  <Input inputMode="numeric" {...of('low')} />
                </Field>
                <Field label="Highest">
                  <Input inputMode="numeric" {...of('high')} />
                </Field>
              </div>
              <Field label="What lowered it" error={problems.factors}>
                <Textarea rows={3} placeholder="One per line" {...of('factors')} />
              </Field>
            </div>
          )}
          <div className={styles.group}>
            {unsent ? (
              <p className={look.mute}>{unsent}</p>
            ) : (
              <Check
                name="email"
                label={one ? `Email ${shown.email}` : 'Email the letters'}
                checked={mails}
                onChange={({ target }) => setMails(target.checked)}
              />
            )}
          </div>
        </div>
        <Letter content={signedBy(declineMail(written(shown)), sender)} className={styles.beside} />
      </form>
    </Dialog>
  );
}

const ALL = Object.entries(REASONS) as [Reason, string][];

function Reasons({ chosen, choose }: { chosen: Reason[]; choose: (reasons: Reason[]) => void }) {
  return (
    <div className={look.chips} role="group" aria-label="Reasons">
      {ALL.map(([reason, label], index) => {
        const on = chosen.includes(reason);
        return (
          <button
            key={reason}
            type="button"
            className={look.chip}
            aria-pressed={on}
            data-autofocus={index === 0 || undefined}
            onClick={() =>
              // In their own order, also in the letter.
              choose(
                ALL.flatMap(([one]) =>
                  (one === reason ? !on : chosen.includes(one)) ? [one] : [],
                ),
              )
            }
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}

/** Who made the report. The one from the last time is only shown. */
function CompanyFields({
  known,
  company,
  about,
  problems,
}: {
  known: Company | null;
  company: Company;
  about: (field: keyof Company) => { name: string; value: string };
  problems: DeclineProblems;
}) {
  const [typing, setTyping] = useState(!known);
  if (!typing)
    return (
      <div className={styles.known}>
        <span>
          {company.name}
          <small>{company.address}</small>
          <small>{company.phone}</small>
        </span>
        <button type="button" className={look.text} onClick={() => setTyping(true)}>
          Change
        </button>
        {(['name', 'address', 'phone'] as const).map((field) => (
          <input key={field} type="hidden" name={field} value={company[field]} />
        ))}
      </div>
    );
  return (
    <>
      <FormRow>
        <Field label="Company" error={problems.name}>
          <Input {...about('name')} />
        </Field>
        <Field label="Phone" error={problems.phone}>
          <Input type="tel" {...about('phone')} />
        </Field>
      </FormRow>
      <Field label="Address" error={problems.address}>
        <Input {...about('address')} />
      </Field>
    </>
  );
}
