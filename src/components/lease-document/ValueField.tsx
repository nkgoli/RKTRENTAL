'use client';

import { useId, type ChangeEvent, type KeyboardEvent } from 'react';
import { cx } from '@/components/ui/cx';
import type { LocalRule } from '@/lib/lease-create/state-leases';
import { LIMITS } from '@/lib/lease-create/template-content';
import { stateCode, stateName } from '@/lib/lease-create/us-states';
import { SourceLink } from './SourceLink';
import styles from './workspace.module.css';

/** One value the wording uses, with the state's own number beside it when there is one. */
export function ValueField({
  name,
  label,
  value,
  onChange,
  placeholder,
  money,
  state,
  rule,
  autoFocus,
  onDone,
}: {
  name: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** Shown while it is empty. */
  placeholder: string;
  money?: boolean;
  state?: string | null;
  rule?: LocalRule;
  autoFocus?: boolean;
  /** Enter. */
  onDone?: () => void;
}) {
  const id = useId();
  const differs = rule && ![rule.value, rule.start].includes(value.trim());
  // Some values are a sentence long, so the box grows with them.
  const Control = money ? 'input' : 'textarea';
  return (
    <div className={styles.value}>
      <label htmlFor={id}>{label}</label>
      <span className={cx(money && styles.money)}>
        <Control
          id={id}
          className={cx(styles.control, !value.trim() && styles.asks)}
          value={value}
          maxLength={LIMITS.value}
          {...(money ? { inputMode: 'decimal' } : { rows: 1 })}
          placeholder={placeholder}
          autoFocus={autoFocus}
          data-field-value={name}
          onChange={(event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
            onChange(event.target.value.replace(/\s*\n\s*/g, ' '))
          }
          onKeyDown={(event: KeyboardEvent) => {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            onDone?.();
          }}
        />
      </span>
      {rule?.cite && rule.url && (
        <p className={styles.rule}>
          {differs && stateCode(state) && (
            <>
              {stateName(state)}: {rule.value}
              <button type="button" onClick={() => onChange(rule.value)}>
                Use
              </button>
            </>
          )}
          <SourceLink cite={rule.cite} url={rule.url} />
        </p>
      )}
    </div>
  );
}
