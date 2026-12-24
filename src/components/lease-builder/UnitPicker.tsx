'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { HomeArt, homeKind } from '@/components/art/HomeArt';
import { hueOf } from '@/components/art/hues';
import { Scene } from '@/components/art/Scene';
import { cx } from '@/components/ui';
import ws from '@/components/lease-document/workspace.module.css';
import { wholeDays } from '@/lib/properties/format';
import { Glyph } from './icons';
import styles from './lease-builder.module.css';
import { useBuilderShell } from './useBuilderShell';

export type PickerUnit = {
  id: string;
  property: string;
  propertyId: string;
  /** "Unit 3A", or "Entire home". */
  name: string;
  status: string;
  /** Its lease: "Until Jun 30, 2027", or month to month. */
  lease?: string;
  /** A lease already started for it. */
  draft?: { id: string; saved: string };
};

const STATUS: Record<string, [string, string]> = {
  VACANT: ['Vacant', 'success'],
  OCCUPIED: ['Occupied', ''],
  TURNOVER: ['Turnover', 'warning'],
};

const labelOf = (unit: PickerUnit) => `${unit.property} · ${unit.name}`;
const isOpen = (unit: PickerUnit) => unit.status !== 'OCCUPIED';

/** Where the lease is for, when it was opened without a unit or one is already started there. */
export function UnitPicker({
  units,
  backHref,
  context = {},
  initialUnit = '',
}: {
  units: PickerUnit[];
  backHref: string;
  context?: { applicant?: string; tenants?: string[]; from?: string; renew?: string };
  initialUnit?: string;
}) {
  const hydrated = useBuilderShell();
  const [selectedId, setSelectedId] = useState(initialUnit);
  const [query, setQuery] = useState('');
  // Most new leases are for a home without one.
  const open = units.filter(isOpen);
  const mixed = open.length > 0 && open.length < units.length;
  const [all, setAll] = useState(
    () => !mixed || units.some((unit) => unit.id === initialUnit && !isOpen(unit)),
  );
  const list = useRef<HTMLFieldSetElement>(null);
  const groups = useMemo(() => {
    const byProperty = new Map<string, PickerUnit[]>();
    for (const unit of units)
      byProperty.set(unit.property, [...(byProperty.get(unit.property) ?? []), unit]);
    // Unit 2 before Unit 10.
    return [...byProperty].map(
      ([property, group]) =>
        [
          property,
          group.sort((a, b) => a.name.localeCompare(b.name, 'en-US', { numeric: true })),
        ] as const,
    );
  }, [units]);
  const words = query.trim().toLowerCase();
  // A search looks everywhere.
  const matches = (unit: PickerUnit) =>
    words ? labelOf(unit).toLowerCase().includes(words) : all || isOpen(unit);
  // A unit the list does not show is not chosen, so no lease starts for a home out of sight.
  const selected = units.find((unit) => unit.id === selectedId && matches(unit));

  useEffect(() => {
    if (hydrated && initialUnit)
      list.current?.querySelector('input:checked')?.scrollIntoView?.({ block: 'center' });
  }, [hydrated, initialUnit]);

  return (
    <div
      className={ws.page}
      data-focus="own"
      role="region"
      aria-label="New lease"
      inert={!hydrated}
    >
      <div className={cx(ws.canvas, styles.picker)}>
        <form method="get" action="/leases/new" className={styles.pickerCard}>
          {context.applicant && <input type="hidden" name="applicant" value={context.applicant} />}
          {context.tenants?.map((id) => (
            <input key={id} type="hidden" name="tenant" value={id} />
          ))}
          {context.from && <input type="hidden" name="from" value={context.from} />}
          {context.renew && <input type="hidden" name="renew" value={context.renew} />}
          {selected?.draft && <input type="hidden" name="fresh" value="1" />}
          <header>
            <h1>Which unit?</h1>
            <Scene name="properties" />
          </header>
          {units.length > 0 ? (
            <>
              <div className={styles.searchField}>
                <Glyph name="search" />
                <input
                  className={ws.control}
                  type="search"
                  aria-label="Search units"
                  placeholder="Search properties and units"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  // Enter searches; it does not start the lease.
                  onKeyDown={(event) => event.key === 'Enter' && event.preventDefault()}
                />
              </div>
              {mixed && (
                <div className={ws.choice} role="group" aria-label="Show">
                  {(
                    [
                      [false, 'Available', open.length],
                      [true, 'All', units.length],
                    ] as const
                  ).map(([value, label, count]) => (
                    <label key={label}>
                      <input
                        type="radio"
                        name="show"
                        form=""
                        checked={all === value}
                        aria-label={`${label} units`}
                        onChange={() => setAll(value)}
                      />
                      {label} {count}
                    </label>
                  ))}
                </div>
              )}
              <fieldset className={styles.units} ref={list}>
                <legend className={ws.srOnly}>Property / unit</legend>
                {groups.map(([property, group]) => (
                  <div
                    key={property}
                    role="group"
                    aria-label={property}
                    hidden={!group.some(matches)}
                    data-hue={hueOf(group[0].propertyId)}
                  >
                    <p aria-hidden="true">
                      <span className={ws.homeTile}>
                        <HomeArt seed={group[0].propertyId} kind={homeKind(group.length)} />
                      </span>
                      {property}
                    </p>
                    {group.map((unit) => {
                      const [status, tone] = STATUS[unit.status] ?? [unit.status, ''];
                      return (
                        <label key={unit.id} hidden={!matches(unit)}>
                          <input
                            type="radio"
                            name="unit"
                            value={unit.id}
                            required
                            checked={unit === selected}
                            aria-label={labelOf(unit)}
                            aria-describedby={`unit-${unit.id}`}
                            onChange={() => setSelectedId(unit.id)}
                          />
                          <span>{unit.name}</span>
                          <small id={`unit-${unit.id}`}>
                            {unit.draft ? (
                              <span>Draft saved {wholeDays(unit.draft.saved)}</span>
                            ) : (
                              unit.lease && <span>{wholeDays(unit.lease)}</span>
                            )}
                            <span className={cx('badge', tone)}>{status}</span>
                          </small>
                        </label>
                      );
                    })}
                  </div>
                ))}
                {!units.some(matches) && (
                  <p className={styles.empty}>No units match “{query.trim()}”</p>
                )}
              </fieldset>
            </>
          ) : (
            <p className={styles.empty} role="status">
              No units yet. Add a property and unit first.
            </p>
          )}
          <footer>
            <Link className="btn btn-ghost" href={backHref}>
              Cancel
            </Link>
            <span className={styles.gap} />
            {selected?.draft ? (
              <>
                <button type="submit" className="btn btn-secondary">
                  Start a separate lease
                </button>
                <Link
                  className="btn btn-primary"
                  href={`/leases/new?draft=${encodeURIComponent(selected.draft.id)}`}
                >
                  Resume draft
                </Link>
              </>
            ) : (
              <button type="submit" className="btn btn-primary" disabled={!units.length}>
                Start lease
              </button>
            )}
          </footer>
        </form>
      </div>
    </div>
  );
}
