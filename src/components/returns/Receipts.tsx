'use client';

import { useRef, useState } from 'react';
import type { Receipt } from '@/lib/expenses/service';
import { MAX_FILE_BYTES } from '@/lib/storage/types';
import look from '../look/look.module.css';
import type { SaveEntry } from '../look/useEntry';
import { Icon } from '../shell/Icons';
import styles from './receipts.module.css';

/** With these alone a phone turns its photos into one of them. */
const TYPES = ['application/pdf', 'image/jpeg', 'image/png'];

export const receiptHref = (id: string) => `/api/files/${id}/preview`;

/** The receipts of a cost or a deduction while it is written down: they change once it is saved. */
export function useReceipts<Problems extends object>({
  of,
  noun,
  given = [],
  onSave,
  partly,
}: {
  /** What the files belong to. */
  of: 'expense' | 'deduction';
  /** The same in words: "cost". */
  noun: string;
  given?: Receipt[];
  onSave: SaveEntry<Problems, { saved: true; id: string }>;
  /** Something was saved, but not all of it. */
  partly: () => void;
}) {
  const [kept, setKept] = useState(given);
  const [added, setAdded] = useState<File[]>([]);
  const gone = useRef<string[]>([]);
  const entry = useRef<string | null>(null);

  const save = async (id: string | null, data: FormData) => {
    // One that is saved already stays the same when only its files have to be tried again.
    const saved = await onSave(entry.current ?? id, data);
    if ('problems' in saved) return saved;
    entry.current = saved.id;
    const up: Receipt[] = [];
    const missing: File[] = [];
    for (const file of added) {
      const receipt = await upload(of, saved.id, file);
      if (receipt) up.push(receipt);
      else missing.push(file);
    }
    const left: string[] = [];
    for (const receipt of gone.current) if (!(await remove(receipt))) left.push(receipt);
    if (!missing.length && !left.length) return saved;
    gone.current = left;
    setKept([...kept, ...up]);
    setAdded(missing);
    partly();
    const message = `The ${noun} is saved, but not its receipts. Try again.`;
    return { problems: {} as Problems, message };
  };

  return {
    save,
    kept,
    added,
    add: (files: File[]) => setAdded([...added, ...files]),
    drop: (file: Receipt | File) => {
      if (file instanceof File) return setAdded(added.filter((other) => other !== file));
      gone.current.push(file.id);
      setKept(kept.filter(({ id }) => id !== file.id));
    },
  };
}

async function upload(kind: string, id: string, file: File): Promise<Receipt | null> {
  const body = new FormData();
  body.set('file', file);
  body.set('targetType', kind);
  body.set('targetId', id);
  try {
    const answer = await fetch('/api/files', { method: 'POST', body });
    return answer.ok ? ((await answer.json()) as { file: Receipt }).file : null;
  } catch {
    return null;
  }
}

/** One that is gone already counts as removed. */
const remove = (id: string) =>
  fetch(`/api/files/${id}`, { method: 'DELETE' }).then(
    ({ ok, status }) => ok || status === 404,
    () => false,
  );

export function Receipts({ kept, added, add, drop }: Omit<ReturnType<typeof useReceipts>, 'save'>) {
  const field = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState('');
  const choose = (chosen: File[]) => {
    const known = chosen.filter(({ type }) => TYPES.includes(type));
    const small = known.filter(({ size }) => size <= MAX_FILE_BYTES);
    setProblem(
      known.length < chosen.length
        ? 'Choose a PDF, or a photo as JPG or PNG.'
        : small.length < known.length
          ? 'A file can have up to 25 MB.'
          : '',
    );
    add(small);
  };
  return (
    <div className={styles.receipts}>
      {[...kept, ...added].map((file, index) => (
        <div key={'id' in file ? file.id : `${index} ${file.name}`} className={styles.file}>
          <Icon name="clip" size={16} />
          {'id' in file ? (
            <a href={receiptHref(file.id)} target="_blank" rel="noreferrer">
              {file.name}
            </a>
          ) : (
            <span>{file.name}</span>
          )}
          <button
            type="button"
            className={look.ghost}
            aria-label={`Remove ${file.name}`}
            onClick={() => {
              drop(file);
              field.current?.focus();
            }}
          >
            <Icon name="close" size={18} />
          </button>
        </div>
      ))}
      <label className="btn btn-secondary">
        Add receipt
        <input
          ref={field}
          type="file"
          accept={TYPES.join(',')}
          multiple
          onChange={(event) => {
            choose(Array.from(event.target.files ?? []));
            // So that the same file can be chosen again after it was taken away.
            event.target.value = '';
          }}
        />
      </label>
      {problem && (
        <span className="field-error" role="alert">
          {problem}
        </span>
      )}
    </div>
  );
}
