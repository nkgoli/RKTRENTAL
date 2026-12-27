'use client';

import { useRef, useState } from 'react';
import type { SignedLeaseProblems } from '@/lib/leases/bring-in-fields';
import { initials } from '@/lib/properties/format';
import look from '../look/look.module.css';
import { Icon } from '../shell/Icons';
import { Field, Input } from '../ui';
import { cx } from '../ui/cx';
import styles from './homes.module.css';

export type Tenant = { id: string; name: string };

/** Who is on a lease: tenants who live here already, and a row for everyone who is typed in. */
export function usePeople(at: readonly Tenant[] = []) {
  const [people, set] = useState({
    here: at.map(({ id }) => id),
    rows: at.length ? [] : [0],
  });
  return { ...people, count: people.here.length + people.rows.length, set };
}

export function People({
  known = [],
  people: { here, rows, count, set },
  problems,
  forget,
}: {
  /** Everyone who lives here. */
  known?: readonly Tenant[];
  people: ReturnType<typeof usePeople>;
  problems: SignedLeaseProblems;
  /** What was wrong with a row is not said beside another one. */
  forget: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const another = useRef<HTMLButtonElement>(null);
  const added = useRef(false);
  const change = (next: { here?: string[]; rows?: number[] }) => {
    set({ here, rows, ...next });
    forget();
  };
  const isBlank = (row: number) =>
    [...root.current!.querySelectorAll<HTMLInputElement>(`[data-row="${row}"] input`)].every(
      ({ value }) => !value.trim(),
    );
  /** Somebody has to be on it. */
  const without = (next: { here: string[]; rows: number[] }) => {
    const nobody = !next.here.length && !next.rows.length;
    added.current = nobody;
    change(nobody ? { ...next, rows: [0] } : next);
    if (!nobody) another.current?.focus();
  };
  const away = known.filter(({ id }) => !here.includes(id));
  return (
    <div className={styles.whos} ref={root}>
      {known
        .filter(({ id }) => here.includes(id))
        .map(({ id, name }) => (
          <div className={cx(look.person, styles.stays)} key={id}>
            <span className={look.face} aria-hidden="true">
              {initials(name)}
            </span>
            <span>
              <b>{name}</b>
              <input type="hidden" name="tenant" value={id} />
            </span>
            <button
              type="button"
              className={look.ghost}
              aria-label={`Remove ${name}`}
              onClick={() => without({ here: here.filter((one) => one !== id), rows })}
            >
              <Icon name="close" size={18} />
            </button>
          </div>
        ))}
      {rows.map((row, index) => (
        <div
          key={row}
          data-row={row}
          className={cx(look.two, look.contact, index > 0 && styles.also)}
          role="group"
          aria-label={count > 1 ? `Tenant ${here.length + index + 1}` : 'Tenant'}
        >
          <Field label="Name" error={problems[`name${index}`]} className={styles.whole}>
            <input
              ref={(field) => {
                if (!field || !added.current || index !== rows.length - 1) return;
                added.current = false;
                field.focus();
              }}
              name="name"
              autoComplete="off"
              maxLength={120}
              required
            />
          </Field>
          {(index > 0 || here.length > 0) && (
            <button
              type="button"
              className={cx(look.ghost, styles.less)}
              aria-label={`Remove tenant ${here.length + index + 1}`}
              onClick={() => without({ here, rows: rows.filter((one) => one !== row) })}
            >
              <Icon name="close" size={18} />
            </button>
          )}
          <Field label="Email" error={problems[`email${index}`]}>
            <Input name="email" type="email" autoComplete="off" maxLength={254} />
          </Field>
          <Field label="Phone" error={problems[`phone${index}`]}>
            <Input name="phone" type="tel" autoComplete="off" />
          </Field>
        </div>
      ))}
      <div className={cx(look.chips, styles.more)}>
        {away.map(({ id, name }) => (
          <button
            key={id}
            type="button"
            className={look.chip}
            onClick={() =>
              // The row that waits for a name isn't needed then.
              change({ here: [...here, id], rows: rows.filter((row) => !isBlank(row)) })
            }
          >
            <Icon name="plus" size={16} />
            {name}
          </button>
        ))}
        <button
          ref={another}
          type="button"
          className={cx(look.text, styles.another)}
          onClick={() => {
            added.current = true;
            change({ rows: [...rows, Math.max(-1, ...rows) + 1] });
          }}
        >
          Another tenant
        </button>
      </div>
    </div>
  );
}
