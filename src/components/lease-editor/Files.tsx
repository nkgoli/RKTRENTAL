'use client';

import { useState } from 'react';
import { changeFile } from '@/components/files/requests';
import look from '@/components/look/look.module.css';
import { FileUploader, type FileUploaderItem, type UploadedDocument } from '@/components/upload';
import styles from './editor.module.css';

export type LeaseFileKind = 'LEASE' | 'ADDENDUM' | 'DISCLOSURE' | 'OTHER';
export type LeaseFile = {
  id: string;
  name: string;
  sizeBytes: number;
  kind: LeaseFileKind;
  /** It went out with this lease before, so it stays an addendum and can't be deleted. */
  sent?: boolean;
  /** It stays out of the version that goes out next. */
  leftOut?: boolean;
};

type Use = 'ADDENDUM' | 'OTHER' | 'LEFT_OUT';
const SIGNED: [Use, string] = ['ADDENDUM', 'Signed with the lease'];
/**
 * Only an addendum is read and signed with the lease, so that is the one thing to decide. The
 * tenant's portal lists every other file on the lease as well, but none that was left out.
 */
const USES: [Use, string][] = [SIGNED, ['OTHER', 'Shared, not signed']];
const USES_ONCE_SENT: [Use, string][] = [SIGNED, ['LEFT_OUT', 'Left out']];

const usedAs = ({ kind, leftOut }: LeaseFile): Use =>
  leftOut ? 'LEFT_OUT' : kind === 'ADDENDUM' ? kind : 'OTHER';

/** Files added to the lease before it goes out. */
export function Files({
  leaseId,
  files,
  onChange,
}: {
  leaseId: string;
  files: LeaseFile[];
  onChange: (recipe: (files: LeaseFile[]) => LeaseFile[]) => void;
}) {
  const [error, setError] = useState('');
  const [saving, setSaving] = useState<string | null>(null);
  const fileOf = ({ document }: FileUploaderItem) => files.find(({ id }) => id === document?.id);

  async function change({ id, name, sent }: LeaseFile, use: Use) {
    setError('');
    setSaving(id);
    const leftOut = use === 'LEFT_OUT';
    const answer = await changeFile(id, sent ? { leftOut } : { kind: use }).catch(() => ({
      message: `${name} could not be changed. Try again.`,
    }));
    setSaving(null);
    if ('message' in answer) return setError(answer.message);
    onChange((list) =>
      list.map((file) =>
        file.id !== id
          ? file
          : sent
            ? { ...file, leftOut }
            : { ...file, kind: use as LeaseFileKind },
      ),
    );
  }

  return (
    <>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      <FileUploader
        key={leaseId}
        kind="document"
        documentKind="ADDENDUM"
        target={{ kind: 'lease', id: leaseId }}
        initialFiles={files}
        accept=".pdf,.doc,.docx,.jpg,.jpeg,.png,.heic,.heif"
        label="Add files"
        note="visible to your tenant"
        renderItemAction={(item) => {
          const file = fileOf(item);
          if (!file) return null;
          return (
            <>
              <a
                className={look.text}
                href={`/api/files/${encodeURIComponent(file.id)}/preview`}
                target="_blank"
                rel="noreferrer"
                aria-label={`Open ${item.name} (opens in a new tab)`}
              >
                Open
              </a>
              {(!file.sent || file.kind === 'ADDENDUM') && (
                <select
                  className={styles.fileKind}
                  aria-label={`Use of ${item.name}`}
                  value={usedAs(file)}
                  disabled={saving !== null}
                  onChange={(event) => void change(file, event.target.value as Use)}
                >
                  {(file.sent ? USES_ONCE_SENT : USES).map(([use, label]) => (
                    <option key={use} value={use}>
                      {label}
                    </option>
                  ))}
                </select>
              )}
            </>
          );
        }}
        stays={(item) => Boolean(fileOf(item)?.sent)}
        onUploaded={({ id, name, sizeBytes }: UploadedDocument) => {
          if (typeof id !== 'string') return;
          const file: LeaseFile = {
            id,
            name: typeof name === 'string' ? name : 'Document',
            sizeBytes: typeof sizeBytes === 'number' ? sizeBytes : 0,
            kind: 'ADDENDUM',
          };
          onChange((list) => [...list.filter((entry) => entry.id !== id), file]);
        }}
        onRemoved={({ document }) =>
          onChange((list) => list.filter(({ id }) => id !== document?.id))
        }
      />
    </>
  );
}
