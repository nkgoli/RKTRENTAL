'use client';

import { useState, type MouseEvent } from 'react';
import { photoHref, photoSources, type Picture } from '@/lib/listings/core';
import { Viewer, placeIn } from '../look/Viewer';
import { Icon } from '../shell/Icons';
import styles from './rent.module.css';

/** As many as stand beside each other. A phone shows one after the other. */
const SHOWN = 5;

/** The photos of a home, and each of them over the whole screen. */
export function Gallery({
  landlord,
  home,
  photos,
}: {
  landlord: string;
  home: string;
  photos: Picture[];
}) {
  /** The one on a phone's screen, and the one that was opened. */
  const [seen, setSeen] = useState(0);
  const [start, setStart] = useState<string | null>(null);
  const count = photos.length;

  const press = (event: MouseEvent, place: number) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    setStart(photos[place].id);
  };

  return (
    <div className={styles.gallery}>
      <div
        className={styles.strip}
        data-shown={Math.min(count, SHOWN)}
        onScroll={({ currentTarget }) => setSeen(placeIn(currentTarget))}
      >
        {photos.map((photo, place) => (
          <a
            key={photo.id}
            href={photoHref(landlord, home, photo.id, 'large')}
            aria-label={`Photo ${place + 1} of ${count}`}
            onClick={(event) => press(event, place)}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              {...photoSources(landlord, home, photo)}
              sizes={
                place
                  ? '(max-width: 900px) 100vw, 300px'
                  : `(max-width: 900px) 100vw, ${count > 1 ? '600px' : '1120px'}`
              }
              alt=""
              loading={place ? 'lazy' : 'eager'}
            />
          </a>
        ))}
      </div>
      {count > 1 && (
        <span className={styles.count} aria-hidden="true">
          {seen + 1} / {count}
        </span>
      )}
      <button
        type="button"
        className={`btn btn-secondary ${styles.all}`}
        onClick={() => setStart(photos[0].id)}
        hidden={count < 2}
      >
        <Icon name="camera" size={18} />
        {`All ${count} photos`}
      </button>
      <Viewer
        start={start}
        onClose={() => setStart(null)}
        photos={photos.map((photo, place) => ({
          id: photo.id,
          picture: (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              {...photoSources(landlord, home, photo)}
              sizes="100vw"
              alt={`Photo ${place + 1} of ${count}`}
              loading="lazy"
            />
          ),
        }))}
      />
    </div>
  );
}
