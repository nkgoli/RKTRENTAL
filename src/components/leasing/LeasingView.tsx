'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
import { loadLeasingAction } from '@/app/(manager)/leasing/actions';
import { rowsOf, STEPS, TITLES, type Row } from '@/lib/leasing/steps';
import type { Leasing } from '@/lib/leasing/types';
import { useAddress } from '../look/address';
import { useLive } from '../look/live';
import look from '../look/look.module.css';
import { MoreMenu } from '../look/Panel';
import { Icon } from '../shell/Icons';
import { cx } from '../ui/cx';
import { useDeeds, type Deeds } from './deeds';
import { LeasingPanel, type LeasingForm } from './LeasingPanel';
import styles from './leasing.module.css';

const ADDRESS = ['home'] as const;
const GROUPS = ['fill', 'renew'] as const;
const TEMPLATES = '/leases/templates';
const MORE = [
  { label: 'Applications', href: '/applications' },
  { label: 'All leases', href: '/leases' },
  { label: 'House rules', href: '/leases/rules' },
  { label: 'Rent analysis', href: '/rent-analysis' },
];
/** What only has to be seen in the panel. */
const SEEN = ['compare', 'questions', 'decline'];

/** The homes that need tenants and the leases that end, each with how far it is. */
export function LeasingView({ leasing: given }: { leasing: Leasing }) {
  const { values, show, open, close } = useAddress(ADDRESS);
  // The home that is open stays on the page, whatever happens to its lease.
  const at = useRef(values.home);
  useEffect(() => {
    at.current = values.home;
  }, [values.home]);
  const load = useCallback(() => loadLeasingAction(at.current), []);
  const [leasing, reload] = useLive(given, load);
  const [entry, setEntry] = useState<{ home: string; form: LeasingForm } | null>(null);
  const groups = GROUPS.map((group) => ({ group, rows: rowsOf(leasing, group) }));
  const row = groups
    .flatMap(({ rows }) => rows)
    .find(({ opening }) => opening.home.id === values.home);

  const see = (home: string, form: LeasingForm | null = null) => {
    setEntry(form && { home, form });
    (row ? show : open)({ home });
  };
  const deeds = useDeeds(reload, (home, person, known) =>
    see(home, { kind: 'same', person, known }),
  );

  // Closing it leaves the keyboard where it was opened from.
  const last = useRef('');
  useEffect(() => {
    const link = document.querySelector<HTMLElement>(
      `[data-home="${CSS.escape(values.home || last.current)}"]`,
    );
    if (last.current && !values.home && document.activeElement === document.body)
      link?.focus({ preventScroll: true });
    if (values.home !== last.current) link?.scrollIntoView?.({ block: 'nearest' });
    last.current = values.home;
  }, [values.home]);

  return (
    <div className={look.body}>
      <div className={cx(look.main, styles.main)}>
        <div className={look.top}>
          <h1>Leasing</h1>
          <div className={cx(look.side, styles.beside)}>
            <Link className="btn btn-secondary" href={TEMPLATES}>
              Templates
            </Link>
            <MoreMenu>
              {MORE.map(({ label, href }) => (
                <li key={href}>
                  <a href={href}>{label}</a>
                </li>
              ))}
              {leasing.page && (
                <li>
                  <a href={leasing.page} target="_blank">
                    Public page
                  </a>
                </li>
              )}
            </MoreMenu>
          </div>
        </div>
        {groups.map(
          ({ group, rows }) =>
            rows.length > 0 && (
              <section key={group} className={styles.flow} aria-labelledby={group}>
                <div className={cx(styles.row, styles.names)}>
                  <h2 id={group} className={look.mute}>
                    {TITLES[group]}
                  </h2>
                  {/* Each row says it as well, for whoever doesn't see the columns. */}
                  <div className={cx(styles.steps, look.mute, look.small)} aria-hidden="true">
                    {STEPS[group].map((name) => (
                      <span key={name}>{name}</span>
                    ))}
                  </div>
                </div>
                <ul>
                  {rows.map((one) => (
                    <Line
                      key={one.opening.home.id}
                      row={one}
                      on={one === row}
                      see={see}
                      deeds={deeds}
                    />
                  ))}
                </ul>
              </section>
            ),
        )}
        {!leasing.openings.length && (
          <p className={styles.none}>
            <Icon name="check" size={18} weight={2.2} />
            Nothing to fill or renew
          </p>
        )}
      </div>
      {row && (
        <LeasingPanel
          key={row.opening.home.id}
          row={row}
          leasing={leasing}
          form={entry?.home === values.home ? entry.form : null}
          setForm={(form) => setEntry(form && { home: values.home, form })}
          deeds={deeds}
          reload={reload}
          close={() => {
            setEntry(null);
            close({ home: '' });
          }}
        />
      )}
    </div>
  );
}

/** One home, how far it is, and what to do next. */
function Line({
  row: { opening, at, text, who, mark, act, done },
  on,
  see,
  deeds,
}: {
  row: Row;
  on: boolean;
  see: (home: string, form?: LeasingForm) => void;
  deeds: Deeds;
}) {
  const { home, building, group } = opening;
  const press = () => {
    if (act?.kind === 'write') deeds.write(home.id);
    else if (act?.kind === 'remind') deeds.remind(home.lease!.offer!);
    else
      see(
        home.id,
        SEEN.includes(act!.kind) ? undefined : { kind: act!.kind as 'list' | 'invite' | 'offer' },
      );
  };
  return (
    <li className={styles.row}>
      <a
        className={look.open}
        data-home={home.id}
        aria-current={on ? 'true' : undefined}
        href={`/leasing?home=${home.id}`}
        onClick={(event: MouseEvent) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          see(home.id);
        }}
      >
        <span className={look.plate} data-mark={mark}>
          {home.no || <Icon name="home" size={20} />}
        </span>
        <span className={look.what}>
          <b>{home.no ? building.name : home.name}</b>
          <span className={cx(look.mute, look.small)}>{who}</span>
        </span>
      </a>
      <div className={styles.steps}>
        {STEPS[group].map((name, index) => (
          <span
            key={name}
            className={styles.step}
            data-step={index < at || at === 4 ? 'done' : index === at ? 'now' : undefined}
          >
            {index === at && (
              <em>
                {name !== text && <span className={styles.name}>{name} · </span>}
                {text}
              </em>
            )}
          </span>
        ))}
      </div>
      <span className={styles.go}>
        {act?.kind === 'link' ? (
          <a
            className="btn btn-secondary"
            href={act.href}
            aria-label={`${act.label}: ${home.name}`}
          >
            {act.label}
          </a>
        ) : act ? (
          <button
            type="button"
            className="btn btn-secondary"
            aria-label={`${act.label}: ${home.name}`}
            disabled={[home.id, home.lease?.offer?.id].includes(deeds.doing)}
            onClick={press}
          >
            {act.label}
          </button>
        ) : (
          done && (
            <span className={styles.done}>
              <Icon name="check" size={18} weight={2.2} />
              {done}
            </span>
          )
        )}
      </span>
    </li>
  );
}
