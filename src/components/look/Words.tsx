'use client';

import { Field, Input, Textarea } from '../ui';
import look from './look.module.css';

/** A few words, an amount or a day, typed in the place where they stand. */
export function Words({
  label,
  hint,
  value,
  lines = 1,
  maxLength,
  amount = false,
  day = false,
  required = true,
  className,
  pending,
  save,
  cancel,
}: {
  label: string;
  hint?: string;
  value?: string;
  /** How many it shows. With one there can't be more. */
  lines?: number;
  maxLength?: number;
  amount?: boolean;
  day?: boolean;
  required?: boolean;
  className?: string;
  pending: boolean;
  save: (words: string) => void;
  /** Missing where nobody has opened it: then it doesn't take the focus either. */
  cancel?: () => void;
}) {
  const field = {
    name: 'words',
    defaultValue: value,
    maxLength,
    autoFocus: Boolean(cancel),
    required,
  };
  return (
    <form
      className={className}
      onSubmit={(event) => {
        event.preventDefault();
        save(String(new FormData(event.currentTarget).get('words')));
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') cancel?.();
      }}
    >
      <Field label={label} hint={hint}>
        {lines > 1 ? (
          <Textarea {...field} rows={lines} />
        ) : (
          <Input
            {...field}
            type={day ? 'date' : undefined}
            autoComplete="off"
            inputMode={amount ? 'decimal' : undefined}
          />
        )}
      </Field>
      <div className={look.end}>
        {cancel && (
          <button type="button" className="btn btn-secondary" onClick={cancel}>
            Cancel
          </button>
        )}
        <button type="submit" className="btn btn-primary" disabled={pending}>
          Save
        </button>
      </div>
    </form>
  );
}
