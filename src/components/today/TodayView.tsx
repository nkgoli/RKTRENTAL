'use client';

import Link from 'next/link';
import { Fragment, useId, useState, type CSSProperties, type ReactNode } from 'react';
import { loadTodayAction } from '@/app/(manager)/properties/home-actions';
import {
  allHomes,
  countsOf,
  dollars,
  faceOf,
  isHome,
  lookFrom,
  lookIn,
  looksOf,
  monthName,
  nameOf,
  rowUnder,
  type Look,
  type Mark,
} from '@/lib/homes/look';
import type { Homes } from '@/lib/homes/types';
import { dateFormat } from '@/lib/date-format';
import { tasksOf, waitingIn, withDone, type Task, type Today } from '@/lib/today/tasks';
import { useBeside } from '../homes/beside';
import { useAddress } from '../look/address';
import { useToday } from '../look/day';
import { useLive } from '../look/live';
import look from '../look/look.module.css';
import { Icon, type IconName } from '../shell/Icons';
import { useMember } from '../shell/member';
import { useWaiting } from '../shell/waiting';
import { cx } from '../ui/cx';
import { FirstSteps } from './FirstSteps';
import styles from './today.module.css';

const ADDRESS = ['look', 'home', 'form', 'add'] as const;
/** So many rows are read at a glance. */
const [FIRST_NOW, FIRST_NEXT] = [12, 8];
/** More homes than this make no picture any more. */
const MANY = 200;
const HOMES = '/properties';

const dayName = dateFormat({ weekday: 'long', month: 'long', day: 'numeric' });
const useDay = (server: string) => dayName(new Date(useToday(server)));

/** What waits, what comes next, and how the month stands. */
export function TodayView({
  today: given,
  vendors,
  email,
}: {
  today: Today;
  vendors: string[];
  /** Emails can be sent. */
  email: boolean;
}) {
  const [today, reload] = useLive(given, loadTodayAction);
  const { homes } = today;
  const who = useMember();
  const address = useAddress(ADDRESS);
  const seen = lookFrom(who, address.values.look);
  const { openHome, follow, beside } = useBeside({
    names: ADDRESS,
    address,
    homes,
    seen,
    vendors,
    email,
    reload,
  });
  const [first] = useState(() => tasksOf(given).now);
  // They stay, ticked off, until the page is opened again.
  const [starting] = useState(given.starting);
  const { now, next } = tasksOf(today);
  useWaiting(waitingIn(now));
  const day = useDay(homes.today);
  const rows = (tasks: Task[]) =>
    tasks.map((task) => (
      <Row
        key={task.key}
        task={task}
        on={task.at?.id === address.values.home}
        look={lookIn(who, task.look)}
        follow={(id) => follow(id, { look: lookIn(who, task.look) })}
        start={() => {
          const { act, at } = task;
          if (at && act && 'form' in act)
            openHome(at.id, act.form, { look: lookIn(who, task.look) });
        }}
      />
    ));
  const waits = withDone(first, now, homes);
  // Before the first lease there is nothing to add up.
  const side = beside ?? (!today.starting && <Sums homes={homes} />);
  return (
    <div className={cx(look.body, styles.today, !side && styles.alone)}>
      <h1 className={styles.day}>{day}</h1>
      <div className={styles.tasks}>
        {starting && <FirstSteps homes={homes} rented={!today.starting} online={today.online} />}
        {(waits.length > 0 || !starting) && (
          <Group title="Now" first={FIRST_NOW} none="All done">
            {rows(waits)}
          </Group>
        )}
        {next.length > 0 && (
          <Group title="Coming up" first={FIRST_NEXT}>
            {rows(next)}
          </Group>
        )}
      </div>
      {side}
    </div>
  );
}

/** Rows under a heading; a long list can be opened all the way. */
function Group({
  title,
  first,
  none,
  children,
}: {
  title: string;
  first: number;
  /** Said when there are no rows. */
  none?: string;
  children: ReactNode[];
}) {
  const id = useId();
  const [all, setAll] = useState(false);
  // One row more takes no more room than the button.
  const shown = all || children.length <= first + 1 ? children : children.slice(0, first);
  return (
    <section className={styles.group} aria-labelledby={id}>
      <h2 id={id} className={look.mute}>
        {title}
      </h2>
      {children.length > 0 ? (
        <ul>{shown}</ul>
      ) : (
        <p className={styles.none}>
          <Icon name="check" size={18} weight={2.2} />
          {none}
        </p>
      )}
      {shown.length < children.length && (
        <button type="button" className={styles.rest} onClick={() => setAll(true)}>
          {children.length - shown.length} more
        </button>
      )}
    </section>
  );
}

/** What isn't about one home. */
const ICONS: Record<string, IconName> = { message: 'mail', mail: 'letter', stripe: 'card' };

function Row({
  task: { key, at, mark, what, where, when, act, done },
  look: seen,
  on,
  follow,
  start,
}: {
  task: Task;
  /** As it stands in an address. */
  look: string;
  on: boolean;
  follow: ReturnType<typeof useBeside>['follow'];
  start: () => void;
}) {
  const row = (
    <>
      <span className={look.plate} data-mark={mark}>
        {at && isHome(at) ? (
          at.no || <Icon name="home" size={20} />
        ) : (
          <Icon name={at ? 'homes' : (ICONS[key] ?? 'home')} size={20} />
        )}
      </span>
      <span className={look.what}>
        <b>{what}</b>
        <span className={cx(look.mute, look.small)}>{where.join(' · ')}</span>
      </span>
    </>
  );
  // What the button is about, for whoever hears it on its own.
  const name = act && `${act.label}: ${at ? nameOf(at) : what}`;
  return (
    <li className={styles.task}>
      {at ? (
        <a
          className={look.open}
          data-home={at.id}
          aria-current={on ? 'true' : undefined}
          href={`/dashboard?${new URLSearchParams({ home: at.id, ...(seen && { look: seen }) })}`}
          onClick={follow(at.id)}
        >
          {row}
        </a>
      ) : (
        <div className={look.open}>{row}</div>
      )}
      <span className={cx(look.mute, styles.when)}>{when}</span>
      <span className={styles.go}>
        {done ? (
          <span className={styles.done}>
            <Icon name="check" size={18} weight={2.2} />
            {done}
          </span>
        ) : act && 'href' in act ? (
          <a className="btn btn-secondary" href={act.href} aria-label={name!}>
            {act.label}
          </a>
        ) : (
          act && (
            <button type="button" className="btn btn-secondary" aria-label={name!} onClick={start}>
              {act.label}
            </button>
          )
        )}
      </span>
    </li>
  );
}

/** How the month's rent, the leases and the repairs stand, of what somebody looks after. */
function Sums({ homes }: { homes: Homes }) {
  const [first, ...others] = looksOf(useMember());
  const all = allHomes(homes);
  const title = first === 'rent' ? `${monthName(homes.month)} rent` : SUMS[first].title;
  return (
    <aside className={styles.sums} aria-label={title}>
      {all.length <= MANY && <Street homes={homes} look={first} />}
      <h2 className={cx(first !== 'rent' && styles.lead)}>{title}</h2>
      {first === 'rent' ? (
        <Rent homes={homes} />
      ) : (
        <Legend look={first} rows={SUMS[first].rows(homes)} first />
      )}
      {others.map((one) =>
        one === 'rent' ? null : (
          <Fragment key={one}>
            <h2 className={styles.also}>{SUMS[one].title}</h2>
            <Legend look={one} rows={SUMS[one].rows(homes)} />
          </Fragment>
        ),
      )}
    </aside>
  );
}

const SUMS = {
  leases: {
    title: 'Leases',
    rows: (homes: Homes) =>
      countsOf(homes, 'leases').filter(({ kind }) => kind === 'ends' || kind === 'soon'),
  },
  repairs: { title: 'Repairs', rows: (homes: Homes) => countsOf(homes, 'repairs') },
};

function Rent({ homes }: { homes: Homes }) {
  const all = allHomes(homes);
  const sum = (pick: (home: (typeof all)[number]) => number) =>
    all.reduce((total, home) => total + pick(home), 0);
  const got = sum(({ gotCents }) => gotCents);
  const due = sum(({ dueCents }) => dueCents);
  const rent = countsOf(homes, 'rent').map((count) => ({
    ...count,
    cents:
      count.kind === 'paid'
        ? got
        : count.kind === 'vacant'
          ? null
          : sum(({ state, openCents }) => (state === count.kind ? openCents : 0)),
  }));
  return (
    <>
      <p className={styles.got}>
        <b>{dollars(got)}</b>
        {due > 0 && <span className={look.mute}>of {dollars(due)}</span>}
      </p>
      <Legend look="rent" rows={rent} />
    </>
  );
}

function Legend({
  look: seen,
  rows,
  first,
}: {
  look: Look;
  rows: { kind: string; mark: Mark; label: string; count: number; cents?: number | null }[];
  /** There is no rent above it. */
  first?: boolean;
}) {
  const asked = lookIn(useMember(), seen);
  return (
    <ul className={cx(styles.legend, first && styles.first)}>
      {rows.map(({ kind, mark, label, count, cents }) => (
        <li key={kind}>
          <a
            href={`${HOMES}?${new URLSearchParams({ ...(asked && { look: asked }), only: kind })}`}
          >
            <span className={look.dot} data-mark={mark} />
            <b className={look.num}>{count}</b>
            <span>{label}</span>
            {cents != null && <b className={look.num}>{dollars(cents)}</b>}
          </a>
        </li>
      ))}
    </ul>
  );
}

/** Every home as a small tile, in the colour of its rent, or of what they look after. */
function Street({ homes, look: seen }: { homes: Homes; look: Look }) {
  return (
    <Link className={styles.street} href={HOMES} aria-label="All homes">
      {homes.buildings.map((building) => (
        <span key={building.id} style={{ '--across': building.columns } as CSSProperties}>
          {building.homes.map((home) => (
            <i
              key={home.id}
              data-mark={faceOf(home, seen, homes.today).mark}
              style={{ gridRow: home.row, gridColumn: home.column }}
            />
          ))}
          {seen === 'repairs' && building.repairs.length > 0 && (
            <i
              data-mark={faceOf(building, seen, homes.today).mark}
              style={{ gridRow: rowUnder(building), gridColumn: '1 / -1' }}
            />
          )}
        </span>
      ))}
    </Link>
  );
}
