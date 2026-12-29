'use client';

import { useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { SaveDialog } from '@/app/(manager)/leases/SaveDialog';
import look from '@/components/look/look.module.css';
import { useEntry } from '@/components/look/useEntry';
import {
  EXTRA_WAYS,
  ExtraFields,
  Ways,
  nounOf,
  wayOf,
  type ExtraWay,
} from '@/components/payments/ExtraFields';
import { Icon } from '@/components/shell/Icons';
import { cx } from '@/components/ui';
import { scheduleOf } from '@/lib/lease-create/validation';
import { dayBefore, formatUsd, type RentExtra } from '@/lib/ledger/core';
import {
  extraViews,
  monthsToChoose,
  whenText,
  type ExtraMonths,
  type ExtraView,
} from '@/lib/ledger/extras';
import { parseExtraInput, type ExtraProblems } from '@/lib/ledger/payment-input';
import { signedMoney } from '@/lib/ledger/statement';
import { newId } from '@/lib/new-id';
import { Fold, type PartProps } from './controls';
import styles from './editor.module.css';

const NO_MONTHS: ExtraMonths = { months: [], first: '', usual: null, whole: null };

/** What comes with the rent each month, like parking, and what is taken off it. */
export function MonthlyCharges({ draft, update, errors }: PartProps) {
  const { extras } = draft;
  const [open, setOpen] = useState<ExtraView | 'new' | null>(null);
  const add = useRef<HTMLButtonElement>(null);
  const { views, choices } = useMemo(() => {
    const lease = scheduleOf(draft);
    // It is written for the time it begins, whenever that is.
    const before = lease && dayBefore(lease.startDate);
    return {
      views: before
        ? extraViews(lease, [], before)
        : draft.extras.map((extra): ExtraView => ({
            ...extra,
            ...{ was: '', starts: null, ends: null, state: 'now', halfway: false },
          })),
      choices: before ? monthsToChoose(lease, [], before) : null,
    };
  }, [draft]);

  return (
    <Fold name="Monthly charges" says={extras.map(({ name }) => name).join(', ') || 'None'}>
      <div className={styles.extras} data-shows="extras">
        {views.length > 0 && (
          <ul className={styles.list}>
            {views.map((extra) => {
              const when = whenText(extra);
              return (
                <li key={extra.id}>
                  <button type="button" className={styles.extra} onClick={() => setOpen(extra)}>
                    <span>
                      {extra.name}
                      {when && <small>{when}</small>}
                    </span>
                    <span>{signedMoney(extra.cents, formatUsd)}</span>
                    <Icon name="right" size={16} weight={2} />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {errors.extras && <p className={styles.error}>{errors.extras}</p>}
        <button ref={add} type="button" className={look.text} onClick={() => setOpen('new')}>
          Add charge
        </button>
      </div>
      {open && (
        <ExtraDialog
          extra={open === 'new' ? null : open}
          choices={choices}
          save={(extra) =>
            update({
              extras: extras.some(({ id }) => id === extra.id)
                ? extras.map((one) => (one.id === extra.id ? extra : one))
                : [...extras, extra],
            })
          }
          remove={(id) => {
            flushSync(() => {
              update({ extras: extras.filter((one) => one.id !== id) });
              setOpen(null);
            });
            // Its line, which had the keyboard, is gone.
            add.current?.focus();
          }}
          close={() => setOpen(null)}
        />
      )}
    </Fold>
  );
}

function ExtraDialog({
  extra,
  choices,
  save: keep,
  remove,
  close,
}: {
  /** Null for a new one. */
  extra: ExtraView | null;
  /** Null until the lease has a day to begin on. */
  choices: ExtraMonths | null;
  save: (extra: RentExtra) => void;
  remove: (id: string) => void;
  close: () => void;
}) {
  const [way, setWay] = useState<ExtraWay>(extra ? wayOf(extra) : 'monthly');
  const noun = nounOf(way);
  const { save, ...entry } = useEntry<ExtraProblems, { made: RentExtra }>({
    noun,
    id: extra?.id ?? null,
    onSave: async (id, data) => {
      const parsed = parseExtraInput(data);
      return parsed.ok ? { made: { ...parsed.data, id: id ?? newId() } } : parsed;
    },
    // Both at once: it is on the lease as soon as the dialog is gone.
    onSaved: (_, { made }) => {
      keep(made);
      close();
    },
  });
  return (
    <SaveDialog
      title={`${extra ? 'Edit' : 'Add'} ${noun}`}
      verb={extra ? 'Save' : `Add ${noun}`}
      entry={entry}
      save={save}
      remove={extra ? () => remove(extra.id) : undefined}
      close={close}
    >
      <Ways ways={EXTRA_WAYS} chosen={way} choose={setWay} />
      <ExtraFields
        discount={way === 'discount'}
        extra={extra ?? undefined}
        choices={choices ?? NO_MONTHS}
        problems={entry.problems}
      />
      {!choices && (
        <p className={cx(look.mute, look.small)}>Set the lease’s dates to choose months.</p>
      )}
    </SaveDialog>
  );
}
