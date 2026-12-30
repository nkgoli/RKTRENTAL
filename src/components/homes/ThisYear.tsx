'use client';

import type { EntryKind } from '@/lib/expenses/entry';
import { ANCHOR, entryHref } from '@/lib/expenses/where';
import { usd } from '@/lib/homes/look';
import type { Homes } from '@/lib/homes/types';
import look from '../look/look.module.css';
import { CostForm, IncomeForm, type Place } from '../money/forms';
import { KINDS } from '../returns/kinds';

/** What was spent this year on a home, or on a building and its homes, or what came in for them. */
export function ThisYear({
  kind,
  place: { propertyId, unitId },
  cents,
  add,
}: {
  kind: EntryKind;
  place: Place;
  cents: number;
  add: () => void;
}) {
  const query = new URLSearchParams({
    ...(unitId && { unit: unitId }),
    ...(kind === 'income' && { list: kind }),
    period: 'YTD',
  });
  return (
    <section className={look.sec}>
      <div className={look.head}>
        <h2>{KINDS[kind].title}</h2>
        <button type="button" className={look.text} aria-label={`Add ${kind}`} onClick={add}>
          Add
        </button>
      </div>
      {cents > 0 && (
        <div className={look.line}>
          <a
            className={look.text}
            href={`/properties/${propertyId}/returns?${query}#${ANCHOR[kind]}`}
          >
            This year
          </a>
          <span>{usd(cents)}</span>
        </div>
      )}
    </section>
  );
}

/** Writes one down for it. */
export function NewEntry({
  kind,
  place,
  homes: { month, today },
  reload,
  done,
  cancel,
}: {
  kind: EntryKind;
  place: Place;
  homes: Pick<Homes, 'month' | 'today'>;
  reload: () => void;
  done: () => void;
  cancel: () => void;
}) {
  const Form = kind === 'income' ? IncomeForm : CostForm;
  return (
    <Form
      place={place}
      month={today.slice(0, 7)}
      properties={[]}
      elsewhere={({ day }) =>
        // Among what is shown of this year.
        day.slice(0, 4) === month.slice(0, 4) && day.slice(0, 7) <= month
          ? undefined
          : { label: 'Show', href: entryHref(kind, { ...place, day }) }
      }
      changed={reload}
      done={done}
      cancel={cancel}
    />
  );
}
