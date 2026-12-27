'use client';
import { useCallback, useState } from 'react';
import { Dialog } from '@/components/ui/Dialog';
import type { MaintenanceEditorData } from '@/lib/maintenance/editor';
import { openedDate } from './editor-view';
import styles from './editor.module.css';

export const editorDate = (value: string) =>
  new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'UTC',
  }).format(new Date(value)) + ' UTC';

/** A photo on this device that isn't uploaded yet. */
export function ChosenPhoto({ file }: { file: File }) {
  const show = useCallback(
    (image: HTMLImageElement) => {
      const url = URL.createObjectURL(file);
      image.src = url;
      return () => URL.revokeObjectURL(url);
    },
    [file],
  );
  // eslint-disable-next-line @next/next/no-img-element
  return <img ref={show} alt="Selected photo preview" />;
}

export function EditorPhoto({
  photo,
  index,
}: {
  photo: MaintenanceEditorData['photos'][number];
  index: number;
}) {
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const name = photo.document?.name ?? `Repair photo ${index + 1}`;
  const url = `/api/files/${photo.documentId}/preview`;
  return (
    <figure className={styles.photo}>
      <button
        type="button"
        className={styles.thumbnail}
        onClick={() => setOpen(true)}
        aria-label={
          failed ? `Preview unavailable · Open for download · ${name}` : `Preview ${name}`
        }
      >
        {failed ? (
          <span>
            Preview unavailable
            <br />
            <small>Open for download</small>
          </span>
        ) : (
          // Authenticated endpoint retains file access checks.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={url} alt={name} onError={() => setFailed(true)} loading="lazy" />
        )}
        <span className={styles.photoOverlay}>Preview ↗</span>
      </button>
      <figcaption>
        <strong title={name}>{name}</strong>
        <time dateTime={photo.createdAt} title={editorDate(photo.createdAt)}>
          {openedDate(photo.createdAt)}
        </time>
      </figcaption>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={name}
        eyebrow="Repair photo"
        size="lg"
        footer={
          <a className="btn btn-secondary" href={`/api/files/${photo.documentId}/download`}>
            Download original
          </a>
        }
      >
        {failed ? (
          <p>Photo preview unavailable. Download the original to view this file.</p>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img className={styles.fullPhoto} src={url} alt={name} onError={() => setFailed(true)} />
        )}
      </Dialog>
    </figure>
  );
}
