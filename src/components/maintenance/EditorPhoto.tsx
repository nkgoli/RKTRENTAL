'use client';
import { useCallback, useState } from 'react';
import { FileMenu } from '@/components/files/FileMenu';
import { LocalTime } from '@/components/lease-document/LocalTime';
import { Dialog } from '@/components/ui/Dialog';
import type { MaintenanceEditorData } from '@/lib/maintenance/editor';
import { fileTitle } from '@/lib/storage/acts';
import styles from './editor.module.css';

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
  photo: { file, createdAt },
}: {
  photo: MaintenanceEditorData['photos'][number];
}) {
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const name = fileTitle(file);
  const url = `/api/files/${file.id}/preview`;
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
        <div>
          <strong title={name}>{name}</strong>
          <LocalTime value={createdAt} dateOnly />
        </div>
        <FileMenu file={file} className={styles.photoMenu} />
      </figcaption>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={name}
        eyebrow="Repair photo"
        size="lg"
        footer={
          <a className="btn btn-secondary" href={`/api/files/${file.id}/download`}>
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
