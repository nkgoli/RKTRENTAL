'use client';

import { useId, type ComponentProps, type ReactNode } from 'react';
import type { Hue } from '@/components/art/hues';
import { cx } from '@/components/ui/cx';
import { SourceLink } from '@/components/lease-document/SourceLink';
import ws from '@/components/lease-document/workspace.module.css';
import { withinLimit } from '@/lib/lease-create/fees';
import { amountText } from '@/lib/lease-create/format';
import type { LimitProblem } from '@/lib/lease-create/state-leases';
import type { WizardDraft, WizardErrors } from '@/lib/lease-create/types';
import { Glyph, type GlyphName } from './icons';
import styles from './lease-builder.module.css';

export type StepProps = {
  draft: WizardDraft;
  update: (patch: Partial<WizardDraft>) => void;
  /** What is wrong, by field. Empty until the step has been tried. */
  errors: WizardErrors;
};

type FieldProps = {
  label: string;
  error?: string;
  /** What this sets in the lease, so the page beside the form can show it. */
  shows?: string;
  className?: string;
  /** Under the control. */
  note?: ReactNode;
};

type Control = {
  id: string;
  className: string;
  'aria-invalid'?: true;
  'aria-describedby'?: string;
};

export function Field({
  label,
  error,
  shows,
  className,
  note,
  children,
}: FieldProps & { children: (control: Control) => ReactNode }) {
  const id = useId();
  const described = [error && `${id}-error`, note && `${id}-note`].filter(Boolean).join(' ');
  return (
    <div className={cx(styles.field, className)} data-shows={shows}>
      <label className={ws.fieldLabel} htmlFor={id}>
        {label}
      </label>
      {children({
        id,
        className: ws.control,
        'aria-invalid': error ? true : undefined,
        'aria-describedby': described || undefined,
      })}
      {error && (
        <p className={ws.problem} id={`${id}-error`}>
          {error}
        </p>
      )}
      {note && (
        <div className={styles.note} id={`${id}-note`}>
          {note}
        </div>
      )}
    </div>
  );
}

export function TextField({
  label,
  error,
  shows,
  className,
  note,
  value,
  onChange,
  money,
  ...input
}: FieldProps & {
  value: string;
  onChange: (value: string) => void;
  money?: boolean;
} & Omit<ComponentProps<'input'>, 'value' | 'onChange' | 'className'>) {
  return (
    <Field label={label} error={error} shows={shows} className={className} note={note}>
      {(control) => (
        <span className={cx(money && ws.money)}>
          <input
            {...control}
            inputMode={money ? 'decimal' : undefined}
            autoComplete="off"
            {...input}
            value={value}
            onChange={(event) => onChange(event.target.value)}
          />
        </span>
      )}
    </Field>
  );
}

export function SelectField({
  label,
  error,
  shows,
  className,
  value,
  onChange,
  children,
}: FieldProps & { value: string; onChange: (value: string) => void; children: ReactNode }) {
  return (
    <Field label={label} error={error} shows={shows} className={className}>
      {(control) => (
        <span className={ws.selectWrap}>
          <select {...control} value={value} onChange={(event) => onChange(event.target.value)}>
            {children}
          </select>
          <Glyph name="chevron" />
        </span>
      )}
    </Field>
  );
}

/** One of a few. */
export function Choice<T extends string>({
  label,
  options,
  value,
  onChange,
  shows,
  row,
  icon,
}: {
  label: string;
  options: readonly (readonly [T, string])[];
  value: T;
  onChange: (value: T) => void;
  shows?: string;
  /** Label and options share a line. */
  row?: boolean;
  icon?: [GlyphName, Hue];
}) {
  const name = useId();
  return (
    <fieldset className={cx(styles.choice, row && styles.choiceRow)} data-shows={shows}>
      <legend className={ws.fieldLabel}>
        {icon && (
          <i className={styles.iconTile} data-hue={icon[1]} aria-hidden="true">
            <Glyph name={icon[0]} />
          </i>
        )}
        {label}
      </legend>
      <div className={ws.choice}>
        {options.map(([key, text]) => (
          <label key={key}>
            <input
              type="radio"
              name={name}
              value={key}
              checked={value === key}
              onChange={() => onChange(key)}
            />
            {text}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** On or off, with what it comes to at the end of the row. */
export const Toggle = ({
  label,
  on,
  onChange,
  shows,
  children,
}: {
  label: string;
  on: boolean;
  onChange: (on: boolean) => void;
  shows?: string;
  children?: ReactNode;
}) => (
  <button
    type="button"
    role="switch"
    aria-checked={on}
    className={cx(ws.switchRow, styles.toggle)}
    data-shows={shows}
    onClick={() => onChange(!on)}
  >
    <span>{label}</span>
    {children && <span className={styles.toggleValue}>{children}</span>}
    <span className={cx('switch', on && 'on')} aria-hidden="true" />
  </button>
);

/** Any of a few. */
export function Chips({
  label,
  options,
  value,
  onChange,
  shows,
}: {
  label: string;
  options: readonly string[];
  value: string[];
  onChange: (value: string[]) => void;
  shows?: string;
}) {
  return (
    <fieldset className={styles.choice} data-shows={shows}>
      <legend className={ws.fieldLabel}>{label}</legend>
      <div className={styles.chips}>
        {options.map((option) => (
          <label key={option}>
            <input
              type="checkbox"
              checked={value.includes(option)}
              onChange={(event) =>
                onChange(
                  // Kept in the order they are listed, so the lease reads the same either way.
                  options.filter((entry) =>
                    entry === option ? event.target.checked : value.includes(entry),
                  ),
                )
              }
            />
            <Glyph name="check" />
            {option}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** An amount past the state's limit: what the limit is, one click to keep to it, and its source. */
export function LimitNote({
  problem,
  update,
}: {
  problem: LimitProblem | undefined;
  update: StepProps['update'];
}) {
  if (!problem) return null;
  return (
    <p className={styles.limit}>
      <Glyph name="alert" />
      <span>{problem.message}</span>
      <button type="button" className={ws.textButton} onClick={() => update(withinLimit(problem))}>
        Use {problem.part === 'graceDays' ? `${problem.fix} days` : amountText(problem.fix)}
      </button>
      <SourceLink cite={problem.cite} url={problem.url} />
    </p>
  );
}
