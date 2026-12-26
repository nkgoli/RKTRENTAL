import { useId } from 'react';
import type { PaidWithName } from '@/lib/ledger';
import { PAID_WITH } from '@/lib/ledger/statement';
import look from '../look/look.module.css';
import { cx } from '../ui/cx';
import styles from './payment-dialog.module.css';

/** How money changed hands outside the app. */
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
      <div className={cx(look.seg, look.thirds)}>
        {(Object.keys(PAID_WITH) as PaidWithName[]).map((way) => (
          <label key={way}>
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
