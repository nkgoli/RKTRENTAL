'use client';

import { useId, useRef, useState } from 'react';
import { newId } from '@/lib/new-id';
import { formatBytes } from '@/lib/properties/format';
import { MAX_FILE_BYTES } from '@/lib/storage/types';
import look from '../look/look.module.css';
import { Icon } from '../shell/Icons';
import { cx } from '../ui/cx';
import styles from './FileChooser.module.css';

const ENDINGS = ['.pdf', '.doc', '.docx', '.jpg', '.jpeg', '.png', '.heic', '.heif'];

/** A file that was chosen before what it belongs to is saved. */
export type ChosenFile = {
  key: string;
  file: File;
  /** It is there already. */
  sent?: boolean;
  /** Why it isn't yet. */
  problem?: string;
};
/** One that is there since before. */
export type KeptFile = { id: string; name: string; sizeBytes: number };

const isKnown = ({ name }: File) => ENDINGS.some((ending) => name.toLowerCase().endsWith(ending));
const isSame = (a: File) => (b: File) =>
  a.name === b.name && a.size === b.size && a.lastModified === b.lastModified;

/** Papers and photos: chosen or dropped here, and sent with everything else. */
export function FileChooser({
  label,
  files,
  choose,
  kept = [],
  drop,
  slim,
  error,
}: {
  /** What the empty box says: "Upload lease". */
  label: string;
  files: readonly ChosenFile[];
  choose: (files: ChosenFile[]) => void;
  kept?: readonly KeptFile[];
  /** Takes off one of those. */
  drop?: (id: string) => void;
  /** There doesn't have to be one. */
  slim?: boolean;
  /** What is wrong with them, or with having none. */
  error?: string;
}) {
  const field = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState('');
  const [over, setOver] = useState(false);
  const says = useId();
  const wrong = problem || error;
  const some = files.length + kept.length > 0;

  const add = (chosen: File[]) => {
    const large = chosen.find(({ size }) => size > MAX_FILE_BYTES);
    setProblem(
      !chosen.every(isKnown)
        ? 'Choose a PDF, a Word file or a photo.'
        : large
          ? `${chosen.length > 1 ? large.name : 'This file'} is larger than 25 MB.`
          : '',
    );
    const fresh = chosen.filter(
      (file) =>
        isKnown(file) &&
        file.size <= MAX_FILE_BYTES &&
        !files.some((one) => isSame(file)(one.file)),
    );
    if (fresh.length) choose([...files, ...fresh.map((file) => ({ key: newId(), file }))]);
  };
  const taken = (take: () => void) => () => {
    setProblem('');
    take();
    field.current?.focus();
  };
  return (
    <div
      className={cx(styles.files, over && styles.over)}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(event) => {
        if (!event.dataTransfer.files.length) return;
        event.preventDefault();
        setOver(false);
        add([...event.dataTransfer.files]);
      }}
    >
      {some && (
        <ul>
          {kept.map(({ id, name, sizeBytes }) => (
            <Line key={id} name={name} size={sizeBytes} remove={taken(() => drop?.(id))} />
          ))}
          {files.map(({ key, file, sent, problem: failed }) => (
            <Line
              key={key}
              name={file.name}
              size={file.size}
              sent={sent}
              problem={failed}
              remove={taken(() => choose(files.filter((one) => one.key !== key)))}
            />
          ))}
        </ul>
      )}
      <label
        className={some ? styles.more : cx(styles.drop, slim && styles.slim)}
        data-wrong={wrong ? '' : undefined}
      >
        {!some && <Icon name="upload" size={20} />}
        {some ? 'Add a file' : label}
        <input
          ref={field}
          type="file"
          multiple
          accept={ENDINGS.join(',')}
          aria-invalid={wrong ? true : undefined}
          aria-describedby={wrong ? says : undefined}
          onChange={(event) => {
            add([...(event.target.files ?? [])]);
            // The same one can be chosen again after it was taken away.
            event.target.value = '';
          }}
        />
      </label>
      {wrong && (
        <span className="field-error" id={says} role="alert">
          {wrong}
        </span>
      )}
    </div>
  );
}

function Line({
  name,
  size,
  sent,
  problem,
  remove,
}: {
  name: string;
  size: number;
  sent?: boolean;
  problem?: string;
  remove: () => void;
}) {
  return (
    <li>
      <Icon name="file" size={20} />
      <span>
        {name}
        {problem && (
          <span className="field-error" role="alert">
            {problem}
          </span>
        )}
      </span>
      <small>{formatBytes(size)}</small>
      {sent ? (
        <span className={styles.sent} role="img" aria-label="Uploaded">
          <Icon name="check" size={18} />
        </span>
      ) : (
        <button type="button" className={look.ghost} aria-label={`Remove ${name}`} onClick={remove}>
          <Icon name="close" size={18} />
        </button>
      )}
    </li>
  );
}
