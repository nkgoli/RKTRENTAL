'use client';

import { useId, useRef, useState } from 'react';
import { allHomes, faceOf, finds, repairStatus, usd } from '@/lib/homes/look';
import type { Home, Homes } from '@/lib/homes/types';
import look from '../look/look.module.css';
import { Door, Panel } from '../look/Panel';
import { Icon } from '../shell/Icons';
import { Field, Input } from '../ui';
import { cx } from '../ui/cx';
import styles from './homes.module.css';

const URGENCY = { late: 0, due: 1, way: 2, paid: 3, none: 4, vacant: 5 };
/** More are found by typing. */
const SHOWN = 40;

/** Which home is the payment or the repair for? Those with late rent come first. */
export function HomePicker({
  adding,
  homes,
  pick,
  close,
}: {
  adding: 'payment' | 'repair';
  homes: Homes;
  pick: (home: string) => void;
  close: () => void;
}) {
  const [typed, setTyped] = useState('');
  const list = useRef<HTMLUListElement>(null);
  const field = useId();
  const paying = adding === 'payment';
  const title = paying ? 'Payment' : 'Repair';
  const found = allHomes(homes)
    .filter((home) => (!paying || home.lease) && finds(home, typed.trim()))
    .sort((a, b) => (paying ? URGENCY[a.state] - URGENCY[b.state] : 0));
  return (
    <Panel label={title} step="ask" close={close}>
      <Door title={title} word mark="ink" close={close} />
      <div className={look.form}>
        <Field label="Home or tenant">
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
              <Choice home={home} paying={paying} today={homes.today} />
            </button>
          </li>
        ))}
      </ul>
      {!found.length && (
        <p className={look.nil} role="status">
          Nothing found
        </p>
      )}
      {paying && (
        <div className={styles.elsewhere}>
          <a className={look.text} href="/payments?record=">
            Someone who moved out
          </a>
        </div>
      )}
    </Panel>
  );
}

function Choice({ home, paying, today }: { home: Home; paying: boolean; today: string }) {
  const face = faceOf(home, paying ? 'rent' : 'repairs', today);
  const repair = home.repairs.find(({ urgent }) => urgent) ?? home.repairs[0];
  const stands = !paying
    ? repair && repairStatus(repair)
    : {
        late: `${usd(home.openCents)} late`,
        due: `${usd(home.openCents)} due`,
        way: 'On its way',
        paid: 'Paid',
        none: '',
        vacant: '',
      }[home.state];
  return (
    <>
      <span className={look.plate} data-mark={face.mark} aria-hidden="true">
        {home.no || <Icon name="home" size={20} />}
      </span>
      <span className={look.what}>
        <b>{home.people.map(({ name }) => name).join(', ') || 'Vacant'}</b>
        <span className={cx(look.mute, look.small)}>{home.name}</span>
      </span>
      {stands && <span className={look.mute}>{stands}</span>}
    </>
  );
}
