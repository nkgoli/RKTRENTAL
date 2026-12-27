'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { FileMenu } from '@/components/files/FileMenu';
import { FileLinks } from '@/components/lease-signing/FileLinks';
import { Badge, Field, Select, useToast } from '@/components/ui';
import { FileUploader } from '@/components/upload';
import type { FileEntry } from '@/lib/storage/acts';
import { FILE_KINDS, kindLabel, type FileKind } from '@/lib/storage/kinds';
import styles from './lease-detail.module.css';
import { DOCUMENT_GROUPS, documentGroup, isRestrictedKind } from './lease-view';

export type LeaseDocumentItem = FileEntry & {
  uploaded: string;
  /** "24 KB"; omitted when unknown. */
  size?: string;
  /** The executed agreement for this lease. */
  signed?: boolean;
};

/** What kind of file it is. */
const fileType = (mimeType: string) =>
  mimeType === 'application/pdf' ? 'PDF' : mimeType.startsWith('image/') ? 'IMG' : 'DOC';

function DocumentRow({ document }: { document: LeaseDocumentItem }) {
  const { id, name, kind, mimeType, uploaded, size, signed, acts } = document;
  return (
    <article className={styles.fileRow}>
      <span className={styles.fileType} aria-hidden="true">
        {fileType(mimeType)}
      </span>
      <div className={styles.fileMeta}>
        <strong>{name}</strong>
        <small>{[kindLabel(kind), uploaded, size].filter(Boolean).join(' · ')}</small>
      </div>
      <div className={styles.fileBadges}>
        {signed && <Badge tone="success">Signed</Badge>}
        {acts.leave === 'back' && <Badge>Left out</Badge>}
        {isRestrictedKind(kind) && (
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
        <FileLinks id={id} name={name} mimeType={mimeType} />
      </div>
      <FileMenu file={document} className={styles.fileMenu} />
    </article>
  );
}

/** A photo shows a home. A picture of a paper is what the paper is. */
const PAPERS = FILE_KINDS.filter(([kind]) => kind !== 'PHOTO');

/**
 * Lease documents grouped as Signed agreement / Addendums / Inspections & IDs (plus other files), each
 * with its preview, its download and what else can be done about it.
 */
export function LeaseDocumentGrid({
  leaseId,
  documents,
}: {
  leaseId: string;
  documents: LeaseDocumentItem[];
}) {
  const router = useRouter();
  const toast = useToast();
  const [kind, setKind] = useState<FileKind>('LEASE');
  // Only groups that hold files; an empty lease shows one line instead of empty sections.
  const groups = DOCUMENT_GROUPS.map((group) => ({
    ...group,
    files: documents.filter((file) => documentGroup(file) === group.key),
  })).filter((group) => group.files.length > 0);
  return (
    <>
      {!documents.length && <p className={styles.emptyGroup}>No lease documents yet.</p>}
      <div className={styles.documentGroups} data-files tabIndex={-1}>
        {groups.map((group) => (
          <section key={group.key} className={styles.documentGroup} aria-label={group.title}>
            <h3 className="eyebrow">
              {group.title} <span className={styles.count}>{group.files.length}</span>
            </h3>
            {group.files.map((document) => (
              <DocumentRow key={document.id} document={document} />
            ))}
          </section>
        ))}
      </div>
      <div className={styles.uploader}>
        <Field label="Type" className={styles.fileKind}>
          <Select value={kind} onChange={({ target }) => setKind(target.value as FileKind)}>
            {PAPERS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
        <FileUploader
          kind="document"
          target={{ kind: 'lease', id: leaseId }}
          documentKind={kind}
          label="Upload lease document"
          note={`${isRestrictedKind(kind) ? 'not visible' : 'visible'} to your tenant`}
          listed
          onUploaded={({ name }) => {
            toast.success(`${name} uploaded`);
            router.refresh();
          }}
        />
      </div>
    </>
  );
}
