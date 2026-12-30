'use client';

import { costHref } from '@/lib/expenses/where';
import { usd } from '@/lib/homes/look';
import type { Homes } from '@/lib/homes/types';
import look from '../look/look.module.css';
import { CostForm, type Place } from '../money/forms';

/** What was spent this year on a home, or on a building and its homes. */
export function Costs({
  place: { propertyId, unitId },
  spentCents,
  add,
}: {
  place: Place;
  spentCents: number;
  add: () => void;
}) {
  const query = new URLSearchParams({ ...(unitId && { unit: unitId }), period: 'YTD' });
  return (
    <section className={look.sec}>
      <div className={look.head}>
        <h2>Costs</h2>
        <button type="button" className={look.text} aria-label="Add cost" onClick={add}>
          Add
        </button>
      </div>
      {spentCents > 0 && (
        <div className={look.line}>
          <a className={look.text} href={`/properties/${propertyId}/returns?${query}#expenses`}>
            This year
          </a>
          <span>{usd(spentCents)}</span>
        </div>
      )}
    </section>
  );
}

/** Writes one down for it. */
export function NewCost({
  place,
  homes: { month, today },
  reload,
  done,
  cancel,
}: {
  place: Place;
  homes: Pick<Homes, 'month' | 'today'>;
  reload: () => void;
  done: () => void;
  cancel: () => void;
}) {
  return (
    <CostForm
      place={place}
      month={today.slice(0, 7)}
      properties={[]}
      elsewhere={({ day }) =>
        // Among what was spent this year.
        day.slice(0, 4) === month.slice(0, 4) && day.slice(0, 7) <= month
          ? undefined
          : { label: 'Show', href: costHref({ ...place, day }) }
      }
      changed={reload}
      done={done}
      cancel={cancel}
    />
  );
}
