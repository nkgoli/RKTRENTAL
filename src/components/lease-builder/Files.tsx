'use client';

import { useState } from 'react';
import { cx } from '@/components/ui/cx';
import { FileUploader, type UploadedDocument } from '@/components/upload';
import ws from '@/components/lease-document/workspace.module.css';
import styles from './lease-builder.module.css';

export type LeaseFileKind = 'LEASE' | 'ADDENDUM' | 'DISCLOSURE' | 'OTHER';
export type LeaseFile = { id: string; name: string; sizeBytes: number; kind: LeaseFileKind };

/**
 * Only an addendum is read and signed with the lease, so that is the one thing to decide. The
 * tenant's portal lists every file on the lease either way.
 */
const KINDS: [LeaseFileKind, string][] = [
  ['ADDENDUM', 'Signed with the lease'],
  ['OTHER', 'Shared, not signed'],
];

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

  async function setKind(id: string, name: string, kind: LeaseFileKind) {
    setError('');
    setSaving(id);
    const saved = await fetch(`/api/files/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind }),
    }).then(
      (response) => response.ok,
      () => false,
    );
    setSaving(null);
    if (saved) onChange((list) => list.map((file) => (file.id === id ? { ...file, kind } : file)));
    else setError(`${name} could not be changed. Try again.`);
  }

  return (
    <>
      {error && (
        <p className={ws.problem} role="alert">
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
          const id = item.document?.id;
          if (typeof id !== 'string') return null;
          const kind = files.find((file) => file.id === id)?.kind ?? 'ADDENDUM';
          return (
            <>
              <a
                className={cx(ws.textButton, styles.fileOpen)}
                href={`/api/files/${encodeURIComponent(id)}/preview`}
                target="_blank"
                rel="noreferrer"
                aria-label={`Open ${item.name} (opens in a new tab)`}
              >
                Open
              </a>
              <select
                className={styles.fileKind}
                aria-label={`Use of ${item.name}`}
                value={kind === 'ADDENDUM' ? kind : 'OTHER'}
                disabled={saving !== null}
                onChange={(event) =>
                  void setKind(id, item.name, event.target.value as LeaseFileKind)
                }
              >
                {KINDS.map(([kind, label]) => (
                  <option key={kind} value={kind}>
                    {label}
                  </option>
                ))}
              </select>
            </>
          );
        }}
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
        onRemove={async (item) => {
          const id = item.document?.id;
          if (!id) return;
          const response = await fetch(`/api/files/${id}`, { method: 'DELETE' });
          // Already gone is as good as removed.
          if (!response.ok && response.status !== 404)
            throw new Error('The file could not be removed.');
          onChange((list) => list.filter((file) => file.id !== id));
        }}
      />
    </>
  );
}
