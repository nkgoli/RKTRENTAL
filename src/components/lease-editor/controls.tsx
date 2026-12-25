'use client';

import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { SourceLink } from '@/components/lease-document/SourceLink';
import look from '@/components/look/look.module.css';
import { Icon } from '@/components/shell/Icons';
import { cx } from '@/components/ui/cx';
import { withinLimit } from '@/lib/lease-create/fees';
import { amountText } from '@/lib/lease-create/format';
import type { LimitProblem } from '@/lib/lease-create/state-leases';
import type { WizardDraft, WizardErrors } from '@/lib/lease-create/types';
import styles from './editor.module.css';

export type Update = (patch: Partial<WizardDraft>) => void;
export type PartProps = { draft: WizardDraft; update: Update; errors: WizardErrors };

type FieldProps = {
  label: string;
  error?: string;
  note?: ReactNode;
  /** The lease's values and conditions it sets, separated by spaces. */
  shows?: string;
  className?: string;
};
type Control = { id: string; 'aria-invalid'?: true; 'aria-describedby'?: string };

function Field({
  label,
  error,
  note,
  shows,
  className,
  children,
}: FieldProps & { children: (control: Control) => ReactNode }) {
  const id = useId();
  const described = [error && `${id}-error`, note && `${id}-note`].filter(Boolean).join(' ');
  return (
    <div className={cx('field', className)} data-shows={shows}>
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      {children({
        id,
        'aria-invalid': error ? true : undefined,
        'aria-describedby': described || undefined,
      })}
      {error && (
        <span className="field-error" id={`${id}-error`}>
          {error}
        </span>
      )}
      {note && (
        <span className="hint" id={`${id}-note`}>
          {note}
        </span>
      )}
    </div>
  );
}

/** How a value reads while nobody is typing it. */
const READS = {
  money: (value: string) => amountText(value).replace(/\.00$/, '') || value,
  days: (value: string) =>
    /^\d+$/.test(value) ? `${value} ${value === '1' ? 'day' : 'days'}` : value,
};

/** Reads the way the lease says it until it is typed in: "$1,250", then 1250. */
export function TextField({
  label,
  error,
  note,
  shows,
  className,
  value,
  onChange,
  kind,
  ...input
}: FieldProps & {
  value: string;
  onChange: (value: string) => void;
  kind?: keyof typeof READS;
} & Omit<ComponentProps<'input'>, 'value' | 'onChange' | 'className'>) {
  const reads = kind && READS[kind];
  const box = useRef<HTMLInputElement>(null);
  const [typing, setTyping] = useState(false);
  useLayoutEffect(() => {
    if (typing && reads) box.current?.select();
  }, [typing, reads]);
  return (
    <Field label={label} error={error} note={note} shows={shows} className={className}>
      {(control) => (
        <input
          {...control}
          ref={box}
          autoComplete="off"
          inputMode={kind === 'money' ? 'decimal' : kind === 'days' ? 'numeric' : undefined}
          {...input}
          value={reads && !typing ? reads(value) : value}
          onFocus={() => setTyping(true)}
          onBlur={() => setTyping(false)}
          onChange={(event) => onChange(event.target.value)}
        />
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
  autoFocus,
  onChange,
  children,
}: Omit<FieldProps, 'note'> & {
  value: string | number;
  autoFocus?: boolean;
  onChange: (value: string) => void;
  children: ReactNode;
}) {
  return (
    <Field label={label} error={error} shows={shows} className={className}>
      {(control) => (
        <select
          {...control}
          value={value}
          autoFocus={autoFocus}
          onChange={(event) => onChange(event.target.value)}
        >
          {children}
        </select>
      )}
    </Field>
  );
}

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
  /** What it comes to. */
  children?: ReactNode;
}) => (
  <button
    type="button"
    role="switch"
    aria-checked={on}
    className={styles.toggle}
    data-shows={shows}
    onClick={() => onChange(!on)}
  >
    <span>{label}</span>
    {children && <span className={look.mute}>{children}</span>}
    <span className={cx('switch', on && 'on')} aria-hidden="true" />
  </button>
);

/** On or off. Without `on` it does something once. */
export const Chip = ({
  on,
  shows,
  onClick,
  children,
}: {
  on?: boolean;
  shows?: string;
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
  children: ReactNode;
}) => (
  <button
    type="button"
    className={look.chip}
    aria-pressed={on}
    data-shows={shows}
    onClick={onClick}
  >
    {on && <Icon name="check" size={15} weight={2.4} />}
    {children}
  </button>
);

/** Any number of them; what was chosen keeps the order of the options. */
export const Chips = ({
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
}) => (
  <div role="group" aria-label={label} className={look.chips} data-shows={shows}>
    {options.map((option) => (
      <Chip
        key={option}
        on={value.includes(option)}
        onClick={() =>
          onChange(
            options.filter((entry) =>
              entry === option ? !value.includes(option) : value.includes(entry),
            ),
          )
        }
      >
        {option}
      </Chip>
    ))}
  </div>
);

/** An amount past what the state allows, with the most it allows one click away. */
export function LimitNote({ problem, update }: { problem?: LimitProblem; update: Update }) {
  if (!problem) return null;
  return (
    <p className={styles.limit}>
      <span>{problem.message}</span>
      <button type="button" className={look.text} onClick={() => update(withinLimit(problem))}>
        Use {problem.part === 'graceDays' ? `${problem.fix} days` : amountText(problem.fix)}
      </button>
      <SourceLink cite={problem.cite} url={problem.url} />
    </p>
  );
}

/** One line that opens in place. Its fields are always there, so the lease can lead to them. */
export const Fold = ({
  name,
  says,
  children,
}: {
  name: string;
  says?: ReactNode;
  children: ReactNode;
}) => (
  <details className={styles.fold}>
    <summary>
      <b>{name}</b>
      <span>{says}</span>
      <Icon name="right" size={16} weight={2} />
    </summary>
    <div className={styles.folded}>{children}</div>
  </details>
);

/** Opens and focuses the control that sets a value or a condition. False when there is none. */
export function focusControl(panel: HTMLElement | null, token: string): boolean {
  const box = panel?.querySelector<HTMLElement>(`[data-shows~="${token}"]`);
  const fold = box?.closest('details');
  if (fold) fold.open = true;
  const control = box?.matches('button, input, select, textarea')
    ? box
    : box?.querySelector<HTMLElement>('input, select, textarea, button');
  control?.scrollIntoView?.({ block: 'center' });
  control?.focus({ preventScroll: true });
  return Boolean(control);
}
