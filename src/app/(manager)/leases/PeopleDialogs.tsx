'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { useToday } from '@/components/look/day';
import look from '@/components/look/look.module.css';
import { useEntry } from '@/components/look/useEntry';
import { Icon } from '@/components/shell/Icons';
import { Button, Check, Field, Input, cx, useToast } from '@/components/ui';
import { firstName } from '@/lib/homes/look';
import type { SignedLeaseProblems } from '@/lib/leases/bring-in-fields';
import type { LeavingDates } from '@/lib/leases/close';
import type { OtherTenant } from '@/lib/leases/people';
import { staleFor, type PeopleView, type Renter } from '@/lib/leases/people-fields';
import { initials } from '@/lib/properties/format';
import { LeavingDate } from './LeavingDate';
import {
  addPersonAction,
  changeDaysAction,
  moveOutAllAction,
  moveOutPersonAction,
  othersToAddAction,
  putBackPersonAction,
  removePersonAction,
} from './people-actions';
import { SaveDialog } from './SaveDialog';
import type { Saved } from './saved';
import { SendAgain, Signatures } from './Signatures';
import styles from './terms.module.css';

/** Who is on a lease, changed while it runs. */

type Close = {
  close: () => void;
  /** Saved: the page shows it by itself. */
  done: () => void;
};
type About = Close & { leaseId: string; view: PeopleView; person: Renter };

/** How many tenants are offered while a name is typed. */
const OFFERED = 4;

/** What it does to the leases that follow, and to what was signed. */
function Follows({
  view,
  after,
  label,
  problem,
  children,
}: {
  view: PeopleView;
  /** Who is on a lease afterwards. */
  after: (people: string[]) => string[];
  /** The same on the leases that follow. */
  label: string;
  problem?: string;
  /** Another choice that stands with the one about the leases that follow. */
  children?: ReactNode;
}) {
  const [next, setNext] = useState(true);
  const [signatures, setSignatures] = useState('');
  const later = view.later.filter(({ people }) => after(people).length !== people.length);
  const stale = [view, ...(next ? later : [])].map((lease) => staleFor(lease, after(lease.people)));
  return (
    <>
      {(children || later.length > 0) && (
        <div className={styles.ticks}>
          {children}
          {later.length > 0 && (
            <Check
              name="next"
              label={label}
              checked={next}
              onChange={({ target }) => setNext(target.checked)}
            />
          )}
        </div>
      )}
      {(stale.includes('signed') || problem) && (
        <Signatures value={signatures} choose={setSignatures} problem={problem} />
      )}
      {stale.includes('sent') && <SendAgain />}
    </>
  );
}

const withThem = (id: string) => (people: string[]) =>
  people.includes(id) ? people : [...people, id];
/** Nobody is taken off a lease that is theirs alone. */
const withoutThem = (id: string) => (people: string[]) =>
  people.length > 1 ? people.filter((one) => one !== id) : people;

/** Somebody moves in with the others: a tenant there is, or a new one. */
export function AddTenant({
  leaseId,
  view,
  email: sends,
  close,
  done,
}: Close & {
  leaseId: string;
  view: PeopleView;
  /** Emails are sent, or kept in the sandbox. */
  email: boolean;
}) {
  const toast = useToast();
  const today = useToday(view.today);
  const [others, setOthers] = useState<OtherTenant[]>([]);
  const [chosen, setChosen] = useState<OtherTenant | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  useEffect(() => {
    let isOpen = true;
    othersToAddAction(leaseId).then(
      (all) => isOpen && setOthers(all),
      // Whoever is meant can be typed in as well.
      () => {},
    );
    return () => {
      isOpen = false;
    };
  }, [leaseId]);
  const { save, forget, ...entry } = useEntry<
    SignedLeaseProblems,
    { saved: true; name: string; emails: string[] }
  >({
    noun: 'lease',
    id: null,
    onSave: (_, data) => addPersonAction(leaseId, data),
    onSaved: (_, saved) => {
      toast.success(`${saved.name} added`);
      for (const problem of saved.emails) toast.error(problem);
      done();
    },
  });
  const { problems } = entry;
  const query = name.trim().toLowerCase();
  // Whose first or last name begins like that, or whose email does.
  const matches =
    query.length < 2
      ? []
      : others.filter((one) =>
          ` ${one.name} ${one.email ?? ''}`.toLowerCase().includes(` ${query}`),
        );
  const choose = (one: OtherTenant | null) => {
    setChosen(one);
    forget();
  };
  return (
    <SaveDialog title="Add tenant" verb="Add" entry={entry} save={save} close={close}>
      {chosen ? (
        <div className={look.person}>
          <span className={look.face} aria-hidden="true">
            {initials(chosen.name)}
          </span>
          <span>
            <b>{chosen.name}</b>
            <small>{chosen.email ?? 'No email'}</small>
            <input type="hidden" name="tenant" value={chosen.id} />
          </span>
          <button
            type="button"
            className={look.ghost}
            aria-label={`Remove ${chosen.name}`}
            autoFocus
            onClick={() => choose(null)}
          >
            <Icon name="close" size={18} />
          </button>
        </div>
      ) : (
        <>
          <Field label="Name" error={problems.name0}>
            <Input
              name="name"
              autoComplete="off"
              maxLength={120}
              value={name}
              onChange={({ target }) => setName(target.value)}
              required
            />
          </Field>
          {matches.length > 0 && (
            <div className={look.chips} role="group" aria-label="Existing tenants">
              {matches.slice(0, OFFERED).map((one) => (
                <button
                  key={one.id}
                  type="button"
                  className={look.chip}
                  onClick={() => choose(one)}
                >
                  <Icon name="plus" size={16} />
                  {one.name}
                  {matches.some((other) => other !== one && other.name === one.name) &&
                    ` (${one.email ?? 'no email'})`}
                </button>
              ))}
            </div>
          )}
          <div className={cx(look.two, look.contact)}>
            <Field label="Email" error={problems.email0}>
              <Input
                name="email"
                type="email"
                autoComplete="off"
                maxLength={254}
                value={email}
                onChange={({ target }) => setEmail(target.value)}
              />
            </Field>
            <Field label="Phone" error={problems.phone0}>
              <Input name="phone" type="tel" autoComplete="off" />
            </Field>
          </div>
        </>
      )}
      <Field label="Move-in date" error={problems.joined}>
        <Input
          name="joined"
          type="date"
          min={view.start}
          max={view.last ?? undefined}
          defaultValue={view.started && today > view.start ? today : view.start}
          required
        />
      </Field>
      <Follows
        view={view}
        after={withThem(chosen?.id ?? '')}
        label="Add to next lease"
        problem={problems.signatures}
      >
        {sends && !chosen && email.trim() && <Check name="login" label="Email them a login" />}
      </Follows>
    </SaveDialog>
  );
}

/** A dialog about one of them. */
function PersonDialog({
  run,
  said,
  done,
  children,
  ...dialog
}: Close & {
  title: string;
  eyebrow?: string;
  description?: string;
  verb?: string;
  tone?: 'danger';
  run: (data: FormData) => Promise<Saved>;
  /** What is said once it is saved. */
  said: string;
  children: (problems: Partial<Record<string, string>>) => ReactNode;
}) {
  const toast = useToast();
  const { save, ...entry } = useEntry<Partial<Record<string, string>>>({
    noun: 'lease',
    id: null,
    onSave: (_, data) => run(data),
    onSaved: () => {
      toast.success(said);
      done();
    },
  });
  return (
    <SaveDialog {...dialog} size="sm" entry={entry} save={save}>
      {children(entry.problems)}
    </SaveDialog>
  );
}

const AutopayStops = () => <p className={cx(look.mute, look.small)}>Their autopay stops.</p>;

/** The days one of them can have left on. */
const daysToLeave = ({ today, last }: PeopleView, { since }: Renter): LeavingDates => {
  const max = last && last < today ? last : today;
  return { value: max, min: since, max };
};

/** One of them moved out, and the lease goes on for the others. Or everybody did, where that is asked. */
export function LeaseLeft({
  leaseId,
  view,
  person,
  everyone,
  ...close
}: About & {
  /** The days that everybody can have left on. */
  everyone?: LeavingDates;
}) {
  const [alone, setAlone] = useState(true);
  const act = alone ? moveOutPersonAction : moveOutAllAction;
  const who = (isAlone: boolean, label: string) => (
    <label>
      <input
        type="radio"
        name="who"
        value={isAlone ? 'one' : 'all'}
        checked={alone === isAlone}
        onChange={() => setAlone(isAlone)}
      />
      {label}
    </label>
  );
  return (
    <PersonDialog
      {...close}
      title="Record move-out"
      eyebrow={everyone ? undefined : person.name}
      run={(data) => act(leaseId, person.id, data)}
      said="Move-out recorded"
    >
      {(problems) => (
        <>
          {everyone && (
            <div className={cx(look.seg, look.wide)} role="radiogroup" aria-label="Who moved out">
              {who(true, `Only ${firstName(person.name)}`)}
              {who(false, 'Everyone')}
            </div>
          )}
          <LeavingDate
            label="Moved out"
            dates={!alone && everyone ? everyone : daysToLeave(view, person)}
            error={problems.left}
          />
          {alone ? (
            <>
              {person.autopay && <AutopayStops />}
              <Follows
                view={view}
                after={withoutThem(person.id)}
                label="Remove from next lease"
                problem={problems.signatures}
              />
            </>
          ) : (
            <p className={cx(look.mute, look.small)}>
              This ends the lease. Unpaid rent for later days comes off.
            </p>
          )}
        </>
      )}
    </PersonDialog>
  );
}

/** One of them was added by mistake. */
export function RemoveTenant({ leaseId, view, person, ...close }: About) {
  return (
    <PersonDialog
      {...close}
      title={`Remove ${person.name}?`}
      description="As if they had never been on this lease."
      verb="Remove"
      tone="danger"
      run={(data) => removePersonAction(leaseId, person.id, data)}
      said={`${person.name} removed`}
    >
      {(problems) => (
        <>
          {person.autopay && <AutopayStops />}
          <Follows
            view={view}
            after={withoutThem(person.id)}
            label="Remove from next lease"
            problem={problems.signatures}
          />
        </>
      )}
    </PersonDialog>
  );
}

/** One of them hasn't moved out after all. */
export function UndoLeft({ leaseId, view, person, ...close }: About) {
  return (
    <PersonDialog
      {...close}
      title="Undo this move-out?"
      eyebrow={person.name}
      description={person.autopay ? 'Autopay stays off until they turn it on again.' : undefined}
      verb="Undo move-out"
      run={(data) => putBackPersonAction(leaseId, person.id, data)}
      said="Move-out undone"
    >
      {(problems) => (
        <Follows
          view={view}
          after={withThem(person.id)}
          label="Add to next lease"
          problem={problems.signatures}
        />
      )}
    </PersonDialog>
  );
}

/** When one of them moved in, and out. */
export function EditDays({ leaseId, view, person, ...close }: About) {
  const last = daysToLeave(view, person).max;
  return (
    <PersonDialog
      {...close}
      title="Edit dates"
      eyebrow={person.name}
      run={(data) => changeDaysAction(leaseId, person.id, data)}
      said="Dates saved"
    >
      {(problems) => (
        <>
          <Field label="Move-in date" error={problems.joined}>
            <Input
              name="joined"
              type="date"
              min={view.start}
              max={(person.left ? last : view.last) ?? undefined}
              defaultValue={person.since}
              required
            />
          </Field>
          {person.left && (
            <Field label="Move-out date" error={problems.left}>
              <Input
                name="left"
                type="date"
                min={view.start}
                max={last}
                defaultValue={person.left}
                required
              />
            </Field>
          )}
        </>
      )}
    </PersonDialog>
  );
}

const DIALOGS = {
  'Record move-out': LeaseLeft,
  'Edit dates': EditDays,
  'Undo move-out': UndoLeft,
} as const;

/** One of these behind a button of its own. */
export function PersonButton({
  what,
  ...about
}: Omit<Parameters<typeof LeaseLeft>[0], keyof Close> & { what: keyof typeof DIALOGS }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const Dialog = DIALOGS[what];
  return (
    <>
      <Button type="button" onClick={() => setOpen(true)}>
        {what}
      </Button>
      {open && (
        <Dialog
          {...about}
          close={() => setOpen(false)}
          done={() => {
            setOpen(false);
            router.refresh();
          }}
        />
      )}
    </>
  );
}
