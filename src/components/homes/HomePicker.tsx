'use client';

import Link from 'next/link';
import { useId, useRef, useState } from 'react';
import { mayOpen } from '@/lib/auth/areas';
import {
  allHomes,
  allPlaces,
  faceOf,
  finds,
  firstRepair,
  isHome,
  repairStatus,
  usd,
} from '@/lib/homes/look';
import type { Home, Homes, Site } from '@/lib/homes/types';
import { WHOLE } from '@/lib/maintenance/where';
import look from '../look/look.module.css';
import { Door, Panel } from '../look/Panel';
import { Icon } from '../shell/Icons';
import { useMember } from '../shell/member';
import { Field, Input } from '../ui';
import { cx } from '../ui/cx';
import styles from './homes.module.css';

const URGENCY = { late: 0, due: 1, way: 2, paid: 3, none: 4, vacant: 5 };
const urgency = (one: Home | Site) => (isHome(one) ? URGENCY[one.state] : 0);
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
/** What it can be for: something can be broken in none of the homes, and tenants need a free one. */
const fits: Record<Added, (homes: Homes) => (Home | Site)[]> = {
  payment: (homes) => allHomes(homes).filter(({ lease }) => lease),
  repair: (homes) => allPlaces(homes).filter((one) => isHome(one) || one.whole),
  tenants: (homes) => allHomes(homes).filter(({ state, starts }) => state === 'vacant' && !starts),
  lease: allHomes,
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
  const possible = fits[adding](homes);
  const found = possible
    .filter((one) => finds(one, typed.trim()))
    .sort((a, b) => (paying ? urgency(a) - urgency(b) : 0));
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
        {found.slice(0, SHOWN).map((one) => (
          <li key={one.id}>
            <button type="button" className={look.open} onClick={() => pick(one.id)}>
              <Choice one={one} adding={adding} today={homes.today} />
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

/** How the rent of a home stands. */
const rentOf = ({ state, openCents }: Home) =>
  ({
    late: `${usd(openCents)} late`,
    due: `${usd(openCents)} due`,
    way: 'On its way',
    paid: 'Paid',
    none: '',
    vacant: '',
  })[state];

/** A home goes by who lives there, unless it is a vacant one that is looked for. */
function wordsOf(one: Home | Site, adding: Added): [string, string] {
  if (!isHome(one)) return [one.name, WHOLE];
  if (adding === 'tenants') return [one.name, one.rentCents ? `${usd(one.rentCents)} a month` : ''];
  return [one.people.map(({ name }) => name).join(', ') || 'Vacant', one.name];
}

function Choice({ one, adding, today }: { one: Home | Site; adding: Added; today: string }) {
  const { mark } = faceOf(one, adding === 'repair' ? 'repairs' : 'rent', today);
  const repair = adding === 'repair' && firstRepair(one);
  const stands = repair ? repairStatus(repair) : adding === 'payment' && isHome(one) && rentOf(one);
  const [first, second] = wordsOf(one, adding);
  return (
    <>
      <span className={look.plate} data-mark={mark} aria-hidden="true">
        {isHome(one) ? one.no || <Icon name="home" size={20} /> : <Icon name="homes" size={20} />}
      </span>
      <span className={look.what}>
        <b>{first}</b>
        {second && <span className={cx(look.mute, look.small)}>{second}</span>}
      </span>
      {stands && <span className={look.mute}>{stands}</span>}
    </>
  );
}
