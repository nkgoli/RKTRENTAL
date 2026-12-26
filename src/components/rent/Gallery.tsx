'use client';

import { useRef, useState, type MouseEvent } from 'react';
import { photoHref, photoSources, type Picture } from '@/lib/listings/core';
import { Icon } from '../shell/Icons';
import styles from './rent.module.css';

/** As many as stand beside each other. A phone shows one after the other. */
const SHOWN = 5;

const placeOf = ({ scrollLeft, clientWidth }: HTMLElement) =>
  clientWidth ? Math.round(scrollLeft / clientWidth) : 0;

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
  const viewer = useRef<HTMLDialogElement>(null);
  const large = useRef<HTMLDivElement>(null);
  /** The one on a phone's screen, and the one that is open. */
  const [seen, setSeen] = useState(0);
  const [at, setAt] = useState(0);
  /** They are loaded once somebody wants to see them. */
  const [opened, setOpened] = useState(false);
  const count = photos.length;

  const go = (place: number, smooth: boolean) => {
    const strip = large.current!;
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    strip.scrollTo({
      left: place * strip.clientWidth,
      behavior: smooth && !calm ? 'smooth' : 'instant',
    });
    setAt(place);
  };
  const open = (place: number) => {
    setOpened(true);
    viewer.current!.showModal();
    requestAnimationFrame(() => go(place, false));
  };
  const press = (event: MouseEvent, place: number) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    open(place);
  };
  const step = (by: 1 | -1) => {
    const place = at + by;
    if (place >= 0 && place < count) go(place, true);
  };

  return (
    <div className={styles.gallery}>
      <div
        className={styles.strip}
        data-shown={Math.min(count, SHOWN)}
        onScroll={({ currentTarget }) => setSeen(placeOf(currentTarget))}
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
        onClick={() => open(0)}
        hidden={count < 2}
      >
        <Icon name="camera" size={18} />
        {`All ${count} photos`}
      </button>
      <dialog
        ref={viewer}
        className={styles.viewer}
        aria-label="Photos"
        onKeyDown={(event) => {
          const by = { ArrowRight: 1, ArrowLeft: -1 }[event.key] as 1 | -1 | undefined;
          if (!by) return;
          // The strip would move a little by itself.
          event.preventDefault();
          step(by);
        }}
      >
        <header>
          <span aria-live="polite">
            {at + 1} / {count}
          </span>
          <button type="button" aria-label="Close" onClick={() => viewer.current!.close()}>
            <Icon name="close" size={24} weight={2} />
          </button>
        </header>
        <button
          type="button"
          className={styles.back}
          aria-label="Previous photo"
          disabled={at === 0}
          onClick={() => step(-1)}
        >
          <Icon name="left" size={28} weight={2} />
        </button>
        <div
          ref={large}
          className={styles.large}
          role="group"
          aria-label="Photo"
          tabIndex={0}
          onScroll={({ currentTarget }) => setAt(placeOf(currentTarget))}
        >
          {opened &&
            photos.map((photo, place) => (
              <div key={photo.id}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  {...photoSources(landlord, home, photo)}
                  sizes="100vw"
                  alt={`Photo ${place + 1} of ${count}`}
                  loading="lazy"
                />
              </div>
            ))}
        </div>
        <button
          type="button"
          className={styles.next}
          aria-label="Next photo"
          disabled={at >= count - 1}
          onClick={() => step(1)}
        >
          <Icon name="right" size={28} weight={2} />
        </button>
      </dialog>
    </div>
  );
}
