'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { Hue } from '@/components/art/hues';
import { FileLinks } from '@/components/lease-signing/FileLinks';
import { Alert, Badge, Button, ConfirmDialog, Dialog, RowMenu, useToast } from '@/components/ui';
import { FileUploader, type UploadedDocument } from '@/components/upload';
import { formatDate } from '@/lib/properties/format';
import styles from './lease-detail.module.css';
import type { DocumentActionState } from './documentActions';
import { DOCUMENT_GROUPS, documentGroup, formatFileSize, isRestrictedKind } from './lease-view';

export type LeaseDocumentItem = {
  id: string;
  name: string;
  kind: string;
  uploaded: string;
  mimeType: string;
  /** "24 KB"; omitted when unknown. */
  size?: string;
  /** The executed agreement for this lease. */
  signed?: boolean;
  /** Part of a lease that was sent for signature, so it cannot be deleted. */
  kept?: boolean;
};

/** What kind of file it is, in its color. A picture is gray. */
const fileLook = (mimeType: string): [type: string, hue?: Hue] =>
  mimeType === 'application/pdf'
    ? ['PDF', 'coral']
    : mimeType.startsWith('image/')
      ? ['IMG']
      : ['DOC', 'blue'];
const kindText = (kind: string) =>
  ({ lease: 'Lease', addendum: 'Addendum', inspection: 'Inspection', id: 'ID' })[kind] ??
  kind.charAt(0).toUpperCase() + kind.slice(1);

/** What the server answered, in words a manager can act on. */
class Refused extends Error {}

function DocumentRow({
  leaseId,
  document,
  onRemoved,
  onRenamed,
}: {
  leaseId: string;
  document: LeaseDocumentItem;
  onRemoved: (name: string) => void;
  onRenamed: (name: string) => void;
}) {
  const formId = useId();
  const [asking, setAsking] = useState<'rename' | 'delete'>();
  const [name, setName] = useState(document.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [type, hue] = fileLook(document.mimeType);

  const ask = (what: 'rename' | 'delete') => {
    setName(document.name);
    setError('');
    setAsking(what);
  };
  const close = () => !busy && setAsking(undefined);
  /** Runs one request; a problem keeps the dialog open with what was typed. */
  async function run(request: () => Promise<void>, fallback: string) {
    setBusy(true);
    setError('');
    try {
      await request();
      setAsking(undefined);
    } catch (problem) {
      setError(problem instanceof Refused ? problem.message : fallback);
    } finally {
      setBusy(false);
    }
  }
  const rename = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void run(async () => {
      const response = await fetch(`/leases/${encodeURIComponent(leaseId)}/documents/rename`, {
        method: 'POST',
        body: form,
      });
      if (!response.ok) throw new Error('Rename failed');
      const state: DocumentActionState = await response.json();
      if (!state.ok || !state.name) throw new Refused(state.message);
      onRenamed(state.name);
    }, 'The file could not be renamed. Please try again.');
  };
  const remove = () =>
    void run(async () => {
      const response = await fetch(`/api/files/${encodeURIComponent(document.id)}`, {
        method: 'DELETE',
      });
      if (!response.ok) throw new Error('Delete failed');
      onRemoved(document.name);
    }, 'The file could not be deleted. Please try again.');

  return (
    <article className={styles.fileRow}>
      <span className={styles.fileType} data-hue={hue} aria-hidden="true">
        {type}
      </span>
      <div className={styles.fileMeta}>
        <strong>{document.name}</strong>
        <small>
          {[kindText(document.kind), document.uploaded, document.size].filter(Boolean).join(' · ')}
        </small>
      </div>
      <div className={styles.fileBadges}>
        {document.signed && <Badge tone="success">Signed</Badge>}
        {isRestrictedKind(document.kind) && (
          <span className={styles.restricted} title="Restricted access: identity document">
            <svg
              aria-hidden="true"
              focusable="false"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect x="5" y="11" width="14" height="10" rx="2" />
              <path d="M8 11V8a4 4 0 0 1 8 0v3" />
            </svg>
            Restricted
          </span>
        )}
      </div>
      <div className={styles.fileOpen}>
        <FileLinks id={document.id} name={document.name} mimeType={document.mimeType} />
      </div>
      <RowMenu label={`More for ${document.name}`} className={styles.fileMenu}>
        <button type="button" onClick={() => ask('rename')}>
          Rename
        </button>
        {document.kept ? (
          <button type="button" disabled>
            Delete <small>Part of the lease</small>
          </button>
        ) : (
          <button type="button" className="danger" onClick={() => ask('delete')}>
            Delete
          </button>
        )}
        <Dialog
          open={asking === 'rename'}
          onClose={close}
          title="Rename file"
          size="sm"
          footer={
            <>
              <Button type="button" variant="secondary" disabled={busy} onClick={close}>
                Cancel
              </Button>
              <Button
                type="submit"
                form={formId}
                variant="primary"
                disabled={busy}
                aria-busy={busy || undefined}
              >
                {busy ? 'Saving…' : 'Save'}
              </Button>
            </>
          }
        >
          <form id={formId} onSubmit={rename} noValidate>
            <input type="hidden" name="id" value={document.id} />
            <input type="hidden" name="leaseId" value={leaseId} />
            <label className="field">
              Name
              <input
                name="name"
                value={name}
                maxLength={200}
                aria-invalid={Boolean(error)}
                aria-describedby={error ? `${formId}error` : undefined}
                onChange={(event) => setName(event.target.value)}
              />
              {error && (
                <small id={`${formId}error`} role="alert">
                  {error}
                </small>
              )}
            </label>
          </form>
        </Dialog>
        <ConfirmDialog
          open={asking === 'delete'}
          onClose={close}
          title={`Delete ${document.name}?`}
          description="This can’t be undone."
          confirmLabel={busy ? 'Deleting…' : 'Delete'}
          pending={busy}
          onConfirm={remove}
        >
          {error && <Alert tone="error">{error}</Alert>}
        </ConfirmDialog>
      </RowMenu>
    </article>
  );
}

/**
 * Lease documents grouped as Signed agreement / Addendums / Inspections & IDs (plus other files),
 * each a file row with its preview, download, rename and confirmed delete.
 */
export function LeaseDocumentGrid({
  leaseId,
  documents,
  withUploader = false,
}: {
  leaseId: string;
  documents: LeaseDocumentItem[];
  withUploader?: boolean;
}) {
  const toast = useToast();
  const [items, setItems] = useState(documents);
  const [removed, setRemoved] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => setItems(documents), [documents]);
  // A deleted row is gone, so the list takes the focus the row had.
  useEffect(() => {
    if (removed) list.current?.focus({ preventScroll: true });
  }, [removed]);

  function uploaded(file: UploadedDocument) {
    if (!file.id || !file.name) return;
    const bytes = Number(file.sizeBytes);
    const item: LeaseDocumentItem = {
      id: file.id,
      name: file.name,
      kind: String(file.kind).toLowerCase(),
      uploaded: formatDate(new Date(String(file.createdAt))),
      mimeType: String(file.mimeType),
      size: formatFileSize(Number.isFinite(bytes) ? bytes : undefined) || undefined,
    };
    // Each completed file updates independently; concurrent uploads and failed
    // items keep their progress/retry controls instead of navigating away.
    setItems((current) => [item, ...current.filter((entry) => entry.id !== item.id)]);
    toast.success(`${item.name} uploaded`);
  }
  // Only groups that hold files; an empty lease shows one line instead of empty sections.
  const groups = DOCUMENT_GROUPS.map((group) => ({
    ...group,
    files: items.filter((item) => documentGroup(item.kind, item.signed) === group.key),
  })).filter((group) => group.files.length > 0);
  return (
    <>
      {!items.length && <p className={styles.emptyGroup}>No lease documents yet.</p>}
      <div className={styles.documentGroups} ref={list} tabIndex={-1}>
        {groups.map((group) => (
          <section key={group.key} className={styles.documentGroup} aria-label={group.title}>
            <h3 className="eyebrow">
              {group.title} <span className={styles.count}>{group.files.length}</span>
            </h3>
            {group.files.map((document) => (
              <DocumentRow
                key={document.id}
                leaseId={leaseId}
                document={document}
                onRenamed={(name) => {
                  toast.success('File renamed');
                  setItems((current) =>
                    current.map((entry) => (entry.id === document.id ? { ...entry, name } : entry)),
                  );
                }}
                onRemoved={(name) => {
                  toast.success(`${name} deleted`);
                  setItems((current) => current.filter((entry) => entry.id !== document.id));
                  setRemoved((count) => count + 1);
                }}
              />
            ))}
          </section>
        ))}
      </div>
      {withUploader && (
        <div className={styles.uploader}>
          <FileUploader
            kind="document"
            target={{ kind: 'lease', id: leaseId }}
            documentKind="LEASE"
            accept=".pdf,.doc,.docx,.jpg,.jpeg,.png"
            label="Upload lease document"
            note="visible to your tenant"
            onUploaded={uploaded}
          />
        </div>
      )}
    </>
  );
}
