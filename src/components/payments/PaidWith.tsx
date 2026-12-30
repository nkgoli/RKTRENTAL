import { useId, useState } from 'react';
import { Field, FormRow, Input } from '@/components/ui';
import type { PaidWithName } from '@/lib/ledger';
import { isNumbered, PAID_WITH } from '@/lib/ledger/statement';
import look from '../look/look.module.css';
import { cx } from '../ui/cx';
import styles from './payment-dialog.module.css';

type Way = { paidWith: PaidWithName | null; checkNumber: string | null };

/** Too long for one of the four columns. */
const LONG: PaidWithName[] = ['MONEY_ORDER', 'BANK_TRANSFER'];

/** The way that is chosen, with what carries a number of its own. */
export function useHandover(entry?: Way) {
  const [paidWith, choose] = useState(entry?.paidWith ?? null);
  const [number, setNumber] = useState(entry?.checkNumber ?? '');
  return { paidWith, choose, number, setNumber };
}

/** How money changed hands outside the app, and what there is to say about it. */
export function Handover({
  label,
  by: { paidWith, choose, number, setNumber },
  note,
  problems,
}: {
  label: string;
  by: ReturnType<typeof useHandover>;
  note?: string | null;
  problems: Partial<Record<'paidWith' | 'checkNumber' | 'note', string>>;
}) {
  const numbered = isNumbered(paidWith);
  return (
    <>
      <PaidWith
        label={label}
        chosen={paidWith}
        choose={choose}
        problem={paidWith ? undefined : problems.paidWith}
      />
      <FormRow>
        {numbered && (
          <Field
            label={paidWith === 'CHECK' ? 'Check number' : 'Order number'}
            error={problems.checkNumber}
          >
            <Input
              name="checkNumber"
              autoComplete="off"
              maxLength={40}
              value={number}
              onChange={(event) => setNumber(event.target.value)}
            />
          </Field>
        )}
        <Field label="Note" error={problems.note} className={numbered ? undefined : styles.wide}>
          <Input name="note" autoComplete="off" maxLength={500} defaultValue={note ?? ''} />
        </Field>
      </FormRow>
    </>
  );
}

export function PaidWith({
  label,
  chosen,
  choose,
  problem,
}: {
  label: string;
  chosen: PaidWithName | null;
  choose: (way: PaidWithName) => void;
  problem?: string;
}) {
  const wrong = useId();
  return (
    <fieldset
      className={look.set}
      role="radiogroup"
      aria-required="true"
      aria-invalid={problem ? true : undefined}
      aria-describedby={problem ? wrong : undefined}
    >
      <legend className="field-label">{label}</legend>
      <div className={cx(look.seg, look.quarters)}>
        {(Object.keys(PAID_WITH) as PaidWithName[]).map((way) => (
          <label key={way} className={LONG.includes(way) ? look.double : undefined}>
            <input
              type="radio"
              name="paidWith"
              value={way}
              checked={chosen === way}
              onChange={() => choose(way)}
            />
            {PAID_WITH[way]}
          </label>
        ))}
      </div>
      {problem && (
        <span className={cx('field-error', styles.wrong)} id={wrong} role="alert">
          {problem}
        </span>
      )}
    </fieldset>
  );
}
