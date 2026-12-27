'use client';

import { useId, useRef, useState } from 'react';
import { newId } from '@/lib/new-id';
import { formatBytes } from '@/lib/properties/format';
import { MAX_FILE_BYTES } from '@/lib/storage/types';
import look from '../look/look.module.css';
import { Icon } from '../shell/Icons';
import { cx } from '../ui/cx';
import styles from './LeaseFiles.module.css';

const ENDINGS = ['.pdf', '.doc', '.docx', '.jpg', '.jpeg', '.png', '.heic', '.heif'];

/** A file that belongs to a lease, chosen before the lease itself is saved. */
export type LeaseFile = {
  key: string;
  file: File;
  /** It is in the lease's files. */
  sent?: boolean;
  /** Why it isn't yet. */
  problem?: string;
};

const isKnown = ({ name }: File) => ENDINGS.some((ending) => name.toLowerCase().endsWith(ending));
const isSame = (a: File) => (b: File) =>
  a.name === b.name && a.size === b.size && a.lastModified === b.lastModified;

/** The signed lease: one file, or a photo of each page. */
export function LeaseFiles({
  files,
  choose,
  error,
}: {
  files: readonly LeaseFile[];
  choose: (files: LeaseFile[]) => void;
  /** What is wrong with having none. */
  error?: string;
}) {
  const field = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState('');
  const [over, setOver] = useState(false);
  const says = useId();
  const wrong = problem || error;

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
      {files.length > 0 && (
        <ul>
          {files.map((one) => (
            <li key={one.key}>
              <Icon name="file" size={20} />
              <span>
                {one.file.name}
                {one.problem && (
                  <span className="field-error" role="alert">
                    {one.problem}
                  </span>
                )}
              </span>
              <small>{formatBytes(one.file.size)}</small>
              {one.sent ? (
                <span className={styles.sent} role="img" aria-label="Uploaded">
                  <Icon name="check" size={18} />
                </span>
              ) : (
                <button
                  type="button"
                  className={look.ghost}
                  aria-label={`Remove ${one.file.name}`}
                  onClick={() => {
                    setProblem('');
                    choose(files.filter(({ key }) => key !== one.key));
                    field.current?.focus();
                  }}
                >
                  <Icon name="close" size={18} />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <label
        className={files.length ? styles.more : styles.drop}
        data-wrong={wrong ? '' : undefined}
      >
        {!files.length && <Icon name="upload" size={20} />}
        {files.length ? 'Add a file' : 'Upload lease'}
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

const NOT_SENT = 'This file could not be uploaded.';

/** Why a file did not go up; nothing once it is there. */
async function send(leaseId: string, file: File): Promise<string | undefined> {
  const body = new FormData();
  body.set('file', file);
  body.set('targetType', 'lease');
  body.set('targetId', leaseId);
  body.set('kind', 'LEASE');
  try {
    const answer = await fetch('/api/files', { method: 'POST', body });
    if (answer.ok) return undefined;
    const { error } = (await answer.json()) as { error?: unknown };
    return typeof error === 'string' && error ? error : NOT_SENT;
  } catch {
    return NOT_SENT;
  }
}

/** Puts files with a lease that is saved, one after another. Those that are there already stay. */
export async function sendFiles(
  leaseId: string,
  files: readonly LeaseFile[],
): Promise<{ files: LeaseFile[]; lost: number }> {
  const after: LeaseFile[] = [];
  for (const one of files) {
    if (one.sent) {
      after.push(one);
      continue;
    }
    const problem = await send(leaseId, one.file);
    after.push({ ...one, sent: !problem, problem });
  }
  return { files: after, lost: after.filter(({ sent }) => !sent).length };
}

/** What a toast says of files that did not go up. */
export const lostText = (lost: number) =>
  lost === 1 ? 'The file could not be uploaded.' : `${lost} files could not be uploaded.`;
