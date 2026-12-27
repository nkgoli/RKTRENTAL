'use client';

import Link from 'next/link';
import { useId, useRef, useState } from 'react';
import { mayOpen } from '@/lib/auth/areas';
import { allHomes, faceOf, finds, repairStatus, usd } from '@/lib/homes/look';
import type { Home, Homes } from '@/lib/homes/types';
import look from '../look/look.module.css';
import { Door, Panel } from '../look/Panel';
import { Icon } from '../shell/Icons';
import { useMember } from '../shell/member';
import { Field, Input } from '../ui';
import { cx } from '../ui/cx';
import styles from './homes.module.css';

const URGENCY = { late: 0, due: 1, way: 2, paid: 3, none: 4, vacant: 5 };
/** More are found by typing. */
const SHOWN = 40;

/** What can be added to a home from anywhere. */
export type Added = 'payment' | 'repair' | 'tenants' | 'lease';
const TITLES: Record<Added, string> = {
  payment: 'Payment',
  repair: 'Repair',
  tenants: 'Tenant',
  lease: 'Upload lease',
};
/** Tenants move into a home that is free. */
const fits: Record<Added, (home: Home) => boolean> = {
  payment: ({ lease }) => Boolean(lease),
  repair: () => true,
  tenants: ({ state, starts }) => state === 'vacant' && !starts,
  lease: () => true,
};

/** Which home is it for? Those with late rent come first. */
export function HomePicker({
  adding,
  homes,
  pick,
  close,
}: {
  adding: Added;
  homes: Homes;
  pick: (home: string) => void;
  close: () => void;
}) {
  const who = useMember();
  const [typed, setTyped] = useState('');
  const list = useRef<HTMLUListElement>(null);
  const field = useId();
  const paying = adding === 'payment';
  const title = TITLES[adding];
  const possible = allHomes(homes).filter(fits[adding]);
  const found = possible
    .filter((home) => finds(home, typed.trim()))
    .sort((a, b) => (paying ? URGENCY[a.state] - URGENCY[b.state] : 0));
  return (
    <Panel label={title} step="ask" close={close}>
      <Door title={title} word mark="ink" close={close} />
      <div className={look.form}>
        <Field label={adding === 'tenants' ? 'Vacant home' : 'Home or tenant'}>
          <Input
            id={field}
            type="search"
            autoComplete="off"
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              const first = list.current?.querySelector('button');
              if (event.key !== 'Enter' && event.key !== 'ArrowDown') return;
              event.preventDefault();
              if (event.key === 'Enter') first?.click();
              else first?.focus();
            }}
          />
        </Field>
      </div>
      <ul className={styles.choices} ref={list}>
        {found.slice(0, SHOWN).map((home) => (
          <li key={home.id}>
            <button type="button" className={look.open} onClick={() => pick(home.id)}>
              <Choice home={home} adding={adding} today={homes.today} />
            </button>
          </li>
        ))}
      </ul>
      {!found.length && (
        <p className={look.nil} role="status">
          {possible.length ? 'Nothing found' : 'No vacant homes'}
        </p>
      )}
      {paying && (
        <div className={styles.elsewhere}>
          <a className={look.text} href="/payments?record=">
            Someone who moved out
          </a>
        </div>
      )}
      {adding === 'tenants' && mayOpen(who, '/properties/new') && (
        <div className={styles.elsewhere}>
          <Link className={look.text} href="/properties/new">
            Add a home
          </Link>
        </div>
      )}
    </Panel>
  );
}

function Choice({ home, adding, today }: { home: Home; adding: Added; today: string }) {
  const paying = adding === 'payment';
  const face = faceOf(home, adding === 'repair' ? 'repairs' : 'rent', today);
  const repair = home.repairs.find(({ urgent }) => urgent) ?? home.repairs[0];
  const stands = !paying
    ? adding === 'repair' && repair && repairStatus(repair)
    : {
        late: `${usd(home.openCents)} late`,
        due: `${usd(home.openCents)} due`,
        way: 'On its way',
        paid: 'Paid',
        none: '',
        vacant: '',
      }[home.state];
  const names = home.people.map(({ name }) => name).join(', ') || 'Vacant';
  const [first, second] =
    adding === 'tenants'
      ? [home.name, home.rentCents ? `${usd(home.rentCents)} a month` : '']
      : [names, home.name];
  return (
    <>
      <span className={look.plate} data-mark={face.mark} aria-hidden="true">
        {home.no || <Icon name="home" size={20} />}
      </span>
      <span className={look.what}>
        <b>{first}</b>
        {second && <span className={cx(look.mute, look.small)}>{second}</span>}
      </span>
      {stands && <span className={look.mute}>{stands}</span>}
    </>
  );
}
