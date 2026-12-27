'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { useAct } from '@/components/look/act';
import { MoreMenu } from '@/components/look/Panel';
import { Avatar, Badge, useToast } from '@/components/ui';
import { canLeave, type PeopleView, type Renter } from '@/lib/leases/people-fields';
import { initials } from '@/lib/properties/format';
import { AddTenant, EditDays, LeaseLeft, RemoveTenant, UndoLeft } from '../PeopleDialogs';
import { makePrimaryAction } from '../people-actions';
import styles from './lease-detail.module.css';

export type LeasePerson = {
  id: string;
  name: string;
  email: string | null;
  isPrimary: boolean;
  /** What is said of when they came or left, where others were there without them. */
  dates: string | null;
};

type PersonDialog = (props: ComponentProps<typeof LeaseLeft>) => ReactNode;
type Doing = { Dialog: PersonDialog; person: Renter; isGone: boolean } | 'add' | null;

const HEADING = 'lease-tenants';

/** Everyone on a lease, and what can be done about each of them while it runs. */
export function LeasePeople({
  leaseId,
  people,
  view,
  email,
}: {
  leaseId: string;
  /** The primary tenant first, and whoever has left last. */
  people: LeasePerson[];
  /** Null for a lease that isn't running: a draft has its editor. */
  view: PeopleView | null;
  /** Emails are sent, or kept in the sandbox. */
  email: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [act, pending] = useAct(() => router.refresh());
  const [doing, setDoing] = useState<Doing>(null);
  const add = useRef<HTMLButtonElement>(null);
  const close = () => setDoing(null);
  const saved = (isGone = false) => {
    // Nothing outside can have the focus until it is closed, and their menu goes with them.
    flushSync(close);
    if (isGone) add.current?.focus();
    router.refresh();
  };
  const primary = ({ id, name }: Renter) =>
    act(
      async () => {
        const answer = await makePrimaryAction(leaseId, id);
        return 'problems' in answer
          ? { message: answer.message ?? 'That didn’t work. Try again.' }
          : answer;
      },
      () => toast.success(`Primary tenant: ${name}`),
    );

  /** Nothing for the only one there ever was. */
  const menu = (person: Renter, isPrimary: boolean) => {
    if (!view || view.renters.length < 2) return null;
    const { left, name } = person;
    const several = view.people.length > 1;
    const ask = (label: string, Dialog: PersonDialog, isGone = false) => (
      <li>
        <button type="button" onClick={() => setDoing({ Dialog, person, isGone })}>
          {label}
        </button>
      </li>
    );
    return (
      <MoreMenu label={`More about ${name}`} className={styles.more}>
        {!left && several && !isPrimary && (
          <li>
            <button type="button" disabled={pending} onClick={() => primary(person)}>
              Make primary
            </button>
          </li>
        )}
        {ask('Edit dates', EditDays)}
        {canLeave(view, person) && ask('Record move-out', LeaseLeft)}
        {!left && several && ask('Remove', RemoveTenant, true)}
        {left && ask('Undo move-out', UndoLeft)}
      </MoreMenu>
    );
  };

  return (
    <section aria-labelledby={HEADING}>
      <div className="card-header">
        <h2 id={HEADING}>Tenants</h2>
        {view && (
          <button
            ref={add}
            type="button"
            className="btn btn-secondary btn-sm"
            aria-label="Add tenant"
            onClick={() => setDoing('add')}
          >
            Add
          </button>
        )}
      </div>
      {people.length ? (
        <ul className={styles.people}>
          {people.map(({ id, name, email: address, isPrimary, dates }) => {
            const renter = view?.renters.find((one) => one.id === id);
            return (
              <li key={id}>
                <Avatar initials={initials(name)} />
                <span className={styles.person}>
                  <span className={styles.personName}>
                    <a href={`/tenants/${id}`}>{name}</a>
                    {isPrimary && <Badge>Primary</Badge>}
                  </span>
                  <small>{address ?? 'No email'}</small>
                  {dates && <small>{dates}</small>}
                </span>
                {renter && menu(renter, isPrimary)}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="muted">No tenants yet.</p>
      )}
      {view && doing === 'add' && (
        <AddTenant leaseId={leaseId} view={view} email={email} close={close} done={() => saved()} />
      )}
      {view && doing && doing !== 'add' && (
        <doing.Dialog
          leaseId={leaseId}
          view={view}
          person={doing.person}
          close={close}
          done={() => saved(doing.isGone)}
        />
      )}
    </section>
  );
}
