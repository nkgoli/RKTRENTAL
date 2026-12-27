'use client';

import { useId } from 'react';
import look from '@/components/look/look.module.css';
import { cx } from '@/components/ui';
import styles from './terms.module.css';

const CHOICES = [
  ['keep', 'Agreed in writing'],
  ['again', 'Sign again'],
] as const;

/** What becomes of the signatures under a lease that everyone has signed, once it is changed. */
export function Signatures({
  value,
  choose,
  problem,
}: {
  /** Empty until somebody has said it. */
  value: string;
  choose: (value: string) => void;
  problem?: string;
}) {
  const id = useId();
  const wrong = value ? undefined : problem;
  return (
    <fieldset
      className={cx(look.set, styles.asked)}
      role="radiogroup"
      aria-required="true"
      aria-invalid={wrong ? true : undefined}
      aria-describedby={wrong ? id : undefined}
      tabIndex={-1}
    >
      <legend className="field-label">Signatures</legend>
      <div className={cx(look.seg, look.wide)}>
        {CHOICES.map(([choice, label]) => (
          <label key={choice}>
            <input
              type="radio"
              name="signatures"
              value={choice}
              checked={value === choice}
              onChange={() => choose(choice)}
            />
            {label}
          </label>
        ))}
      </div>
      {wrong && (
        <span className={cx('field-error', styles.wrong)} id={id} role="alert">
          {wrong}
        </span>
      )}
    </fieldset>
  );
}

/** Said of a lease that was sent, while not everyone has signed it. */
export const SendAgain = () => (
  <p className={cx(look.mute, look.small)}>It has to be sent again to be signed.</p>
);
