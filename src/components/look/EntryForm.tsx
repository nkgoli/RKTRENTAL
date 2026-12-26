'use client';

import type { ReactNode } from 'react';
import { Alert, ConfirmDialog, useToast } from '../ui';
import type { ToastInput } from '../ui/Toast';
import { cx } from '../ui/cx';
import styles from './look.module.css';
import { useEntry, type Ending, type SaveEntry } from './useEntry';

const capital = (word: string) => word[0].toUpperCase() + word.slice(1);

/** What is written down or put right inside a panel. */
export function EntryForm<Problems extends object>({
  noun,
  title = capital(noun),
  id,
  removing,
  ending,
  onSave,
  onRemove,
  afterwards,
  done,
  cancel,
  children,
}: {
  /** What it is, in lower case: "loan". */
  noun: string;
  /** Over one that is there already. */
  title?: string;
  /** Null for a new one. */
  id: string | null;
  /** Said before it is removed. */
  removing?: string;
  ending?: Ending;
  onSave: SaveEntry<Problems>;
  /** For something that can be removed again. */
  onRemove?: (id: string) => Promise<void>;
  afterwards?: (data: FormData) => ToastInput['action'];
  done: () => void;
  cancel: () => void;
  children: (problems: Partial<Problems>) => ReactNode;
}) {
  const toast = useToast();
  const { form, problems, message, pending, words, asking, setAsking, save, remove } = useEntry({
    noun,
    id,
    onSave,
    onRemove,
    ending,
    onSaved: (data) => {
      toast.success(`${capital(noun)} ${id ? 'saved' : 'added'}`, afterwards?.(data));
      done();
    },
    onRemoved: (words) => {
      toast.success(words.done);
      done();
    },
  });
  return (
    <form
      ref={form}
      className={styles.form}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        save(new FormData(event.currentTarget));
      }}
    >
      <h2>{id ? title : `New ${noun}`}</h2>
      {message && <Alert tone="error">{message}</Alert>}
      {children(problems)}
      <div className={styles.end}>
        {id && onRemove && (
          <button
            type="button"
            className={cx('btn btn-ghost', styles.away)}
            disabled={pending}
            onClick={() => setAsking(true)}
          >
            {words.label}
          </button>
        )}
        <button type="button" className="btn btn-secondary" onClick={cancel}>
          Cancel
        </button>
        <button type="submit" className="btn btn-primary" disabled={pending}>
          {pending ? 'Saving…' : `Save ${noun}`}
        </button>
      </div>
      {id && onRemove && (
        <ConfirmDialog
          open={asking}
          onClose={() => setAsking(false)}
          title={words.title}
          description={removing}
          confirmLabel={pending ? words.pending : words.confirm}
          pending={pending}
          onConfirm={remove}
        />
      )}
    </form>
  );
}
