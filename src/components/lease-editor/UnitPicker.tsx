'use client';

import Link from 'next/link';
import { useRef, useState } from 'react';
import ws from '@/components/lease-document/workspace.module.css';
import { useCover } from '@/components/look/cover';
import look from '@/components/look/look.module.css';
import { Icon } from '@/components/shell/Icons';
import { WayTo } from '@/components/shell/WayTo';
import { SearchInput, cx } from '@/components/ui';
import { byNumber } from '@/lib/homes/plan';
import styles from './editor.module.css';

export type PickerUnit = {
  id: string;
  property: string;
  /** Its number, or nothing for a house. */
  no: string;
  status: string;
  /** Its lease: "Until Jun 30, 2027", or month to month. */
  lease?: string;
  /** A lease already started for it. */
  draft?: { id: string; saved: string };
};

const STATUS: Record<string, string> = {
  VACANT: 'Vacant',
  OCCUPIED: 'Occupied',
  TURNOVER: 'Turnover',
};

const nameOf = (unit: PickerUnit) => [unit.property, unit.no].filter(Boolean).join(' ');
const isOpen = (unit: PickerUnit) => unit.status !== 'OCCUPIED';
const inOrder = (a: PickerUnit, b: PickerUnit) =>
  a.property.localeCompare(b.property, 'en-US') || byNumber.compare(a.no, b.no);

/** Which home a lease is for, when that wasn't said or a lease was already started there. */
export function UnitPicker({
  units,
  backHref,
  context = {},
  initialUnit = '',
}: {
  units: PickerUnit[];
  backHref: string;
  /** What the lease was going to be started with. */
  context?: {
    applicant?: string;
    tenants?: string[];
    from?: string;
    renew?: string;
    template?: { id: string; name: string };
  };
  /** The home it was going to be started for. */
  initialUnit?: string;
}) {
  const root = useRef<HTMLDivElement>(null);
  const ready = useCover(root);
  const [query, setQuery] = useState('');
  // Most new leases are for a home without one.
  const open = units.filter(isOpen);
  const mixed = open.length > 0 && open.length < units.length;
  const [all, setAll] = useState(!mixed);
  const words = query.trim().toLowerCase();
  // A search looks everywhere.
  const shown = units
    .filter((unit) => (words ? nameOf(unit).toLowerCase().includes(words) : all || isOpen(unit)))
    .sort(inOrder);
  const asked = units.find((unit) => unit.id === initialUnit && unit.draft);

  const start = (unit: PickerUnit) => {
    const { applicant, tenants = [], from, renew, template } = context;
    const params = new URLSearchParams({ unit: unit.id });
    if (applicant) params.set('applicant', applicant);
    for (const tenant of tenants) params.append('tenant', tenant);
    if (from) params.set('from', from);
    if (renew) params.set('renew', renew);
    if (template) params.set('template', template.id);
    if (unit.draft) params.set('fresh', '1');
    return `/leases/new?${params}`;
  };
  /** For one that is signed already. */
  const signed = initialUnit
    ? `/properties?home=${encodeURIComponent(initialUnit)}&form=lease`
    : '/properties?add=lease';
  const resume = ({ draft }: PickerUnit) => `/leases/new?draft=${encodeURIComponent(draft!.id)}`;

  return (
    <div
      ref={root}
      className={ws.page}
      data-focus="own"
      role="region"
      aria-label="New lease"
      inert={!ready}
    >
      <header className={ws.bar}>
        <Link className={cx('btn btn-secondary', look.square)} href={backHref} aria-label="Close">
          <Icon name="close" />
        </Link>
        <p className={ws.name}>
          <b>New lease</b> {context.template && <span>{context.template.name}</span>}
        </p>
        <Link className={look.text} href={signed}>
          Upload lease
        </Link>
      </header>
      <div className={styles.picker}>
        {asked ? (
          <>
            <h1>{nameOf(asked)} has a draft</h1>
            <p className={look.mute}>Saved {asked.draft!.saved}</p>
            <div className={styles.ways}>
              <Link className="btn btn-primary" href={resume(asked)}>
                Resume draft
              </Link>
              <Link className="btn btn-secondary" href={start(asked)}>
                Start a separate lease
              </Link>
            </div>
          </>
        ) : (
          <>
            <h1>Which home?</h1>
            {units.length > 0 ? (
              <>
                <div className={styles.search}>
                  <SearchInput
                    aria-label="Search homes"
                    placeholder="Search homes"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                  />
                  {mixed && (
                    <div className={look.seg} role="group" aria-label="Show">
                      {(
                        [
                          [false, 'Available', open.length],
                          [true, 'All', units.length],
                        ] as const
                      ).map(([value, label, count]) => (
                        <button
                          key={label}
                          type="button"
                          aria-pressed={all === value}
                          onClick={() => setAll(value)}
                        >
                          {label} {count}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <ul className={styles.homes} aria-label="Homes">
                  {shown.map((unit) => (
                    <li key={unit.id}>
                      <Link
                        className={look.open}
                        href={unit.draft ? resume(unit) : start(unit)}
                        aria-label={`${nameOf(unit)}${unit.draft ? ', resume draft' : ''}`}
                        aria-describedby={`home-${unit.id}`}
                      >
                        <span
                          className={look.plate}
                          data-mark={isOpen(unit) ? 'vacant' : 'plain'}
                          aria-hidden="true"
                        >
                          {unit.no || <Icon name="home" size={20} />}
                        </span>
                        <span className={look.what}>
                          <b>{unit.property}</b>
                          <span className={cx(look.mute, look.small)} id={`home-${unit.id}`}>
                            {unit.draft
                              ? `Draft saved ${unit.draft.saved}`
                              : (unit.lease ?? STATUS[unit.status] ?? unit.status)}
                          </span>
                        </span>
                      </Link>
                      {unit.draft && (
                        <Link
                          className={look.text}
                          href={start(unit)}
                          aria-label={`Start a separate lease for ${nameOf(unit)}`}
                        >
                          New
                        </Link>
                      )}
                    </li>
                  ))}
                </ul>
                {!shown.length && (
                  <p className={look.mute} role="status">
                    Nothing found
                  </p>
                )}
              </>
            ) : (
              <>
                <p className={look.mute} role="status">
                  No homes yet
                </p>
                <WayTo page="/properties/new">
                  <div className={styles.ways}>
                    <Link className="btn btn-primary" href="/properties/new">
                      Add a home
                    </Link>
                  </div>
                </WayTo>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
