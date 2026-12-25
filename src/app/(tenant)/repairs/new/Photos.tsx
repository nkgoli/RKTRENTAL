'use client';

import { useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/shell/Icons';
import { cx } from '@/components/ui/cx';
import { MAX_FILE_BYTES } from '@/lib/storage/types';
import { validateUploadMeta } from '@/lib/storage/validation';
import styles from '../../tenant.module.css';
import { MAX_PHOTOS } from '../format';

const ENDINGS = ['.jpg', '.jpeg', '.png', '.heic', '.heif'];

/** The file as it is sent, or what is wrong with it. */
export function asPhoto(file: File): File | string {
  if (file.size > MAX_FILE_BYTES)
    return `${file.name} is larger than ${Math.round(MAX_FILE_BYTES / 1024 ** 2)} MB.`;
  try {
    const { canonicalMime, extension } = validateUploadMeta({
      fileName: file.name,
      mimeType: file.type,
      sizeBytes: file.size,
    });
    // Not every browser knows what an iPhone's photos are.
    if (ENDINGS.includes(extension))
      return file.type ? file : new File([file], file.name, { type: canonicalMime });
  } catch {
    // It is said below.
  }
  return `${file.name} isn’t a JPG, PNG or HEIC photo.`;
}

/** Each has an address of its own. */
type Added = { file: File; src: string };

function Thumbnail({ file, src }: Added) {
  const [failed, setFailed] = useState(false);
  return (
    <span className={styles.photo}>
      {failed ? (
        file.name
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt={file.name} onError={() => setFailed(true)} />
      )}
    </span>
  );
}

/** Photos that are sent with the form around them. */
export function Photos() {
  const [photos, setPhotos] = useState<Added[]>([]);
  const [problems, setProblems] = useState<string[]>([]);
  const picker = useRef<HTMLInputElement>(null);
  const sent = useRef<HTMLInputElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const shown = useRef(photos);

  useEffect(() => {
    shown.current = photos;
    if (!sent.current || typeof DataTransfer === 'undefined') return;
    const files = new DataTransfer();
    for (const { file } of photos) files.items.add(file);
    sent.current.files = files.files;
  }, [photos]);
  useEffect(() => () => shown.current.forEach(({ src }) => URL.revokeObjectURL(src)), []);

  const add = (files: File[]) => {
    const wrong: string[] = [];
    const good: File[] = [];
    for (const file of files) {
      const photo = asPhoto(file);
      if (typeof photo === 'string') wrong.push(photo);
      else good.push(photo);
    }
    const room = MAX_PHOTOS - photos.length;
    if (good.length > room)
      wrong.push(`Up to ${MAX_PHOTOS} photos. ${good.length - room} not added.`);
    setProblems(wrong);
    setPhotos([
      ...photos,
      ...good.slice(0, room).map((file) => ({ file, src: URL.createObjectURL(file) })),
    ]);
  };
  const remove = ({ src }: Added) => {
    URL.revokeObjectURL(src);
    setProblems([]);
    setPhotos(photos.filter((photo) => photo.src !== src));
    // The cross that was pressed is gone.
    requestAnimationFrame(() => button.current?.focus());
  };

  return (
    <>
      {photos.length > 0 && (
        <ul className={styles.photos} aria-label="Photos">
          {photos.map((photo) => (
            <li key={photo.src}>
              <Thumbnail {...photo} />
              <button
                type="button"
                className={styles.off}
                aria-label={`Remove ${photo.file.name}`}
                onClick={() => remove(photo)}
              >
                <Icon name="close" size={14} weight={2.4} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {problems.length > 0 && (
        <p className={cx('field-error', styles.said)} role="alert">
          {problems.join('\n')}
        </p>
      )}
      {photos.length < MAX_PHOTOS && (
        <button
          type="button"
          className={styles.add}
          ref={button}
          onClick={() => picker.current?.click()}
        >
          <Icon name="camera" size={22} />
          {photos.length ? 'Add more' : 'Add photos'}
        </button>
      )}
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        accept={ENDINGS.join(',')}
        aria-label="Choose photos"
        onChange={({ currentTarget }) => {
          add([...(currentTarget.files ?? [])]);
          // The same photo can be chosen again.
          currentTarget.value = '';
        }}
      />
      <input ref={sent} type="file" name="photos" multiple hidden tabIndex={-1} />
    </>
  );
}
