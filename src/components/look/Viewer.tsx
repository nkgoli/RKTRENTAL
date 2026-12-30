'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from '../shell/Icons';
import styles from './viewer.module.css';

/** Which of the photos in a strip is the one that is seen. */
export const placeIn = ({ scrollLeft, clientWidth }: HTMLElement) =>
  clientWidth ? Math.round(scrollLeft / clientWidth) : 0;

export type Viewed = {
  id: string;
  picture: ReactNode;
  /** Said under it. */
  about?: ReactNode;
  /** What can be done with it, beside the cross. */
  tool?: ReactNode;
};

/** Photos over the whole screen. They are loaded once somebody wants to see them. */
export function Viewer({
  photos,
  start,
  next,
  onClose,
}: {
  photos: Viewed[];
  /** The id of the one to begin with, or null while it is closed. */
  start: string | null;
  /** What to go on with, once the one that was seen stands in another place. */
  next?: { id: string } | null;
  onClose: () => void;
}) {
  const viewer = useRef<HTMLDialogElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const first = useRef(0);
  const [at, setAt] = useState(0);
  const [opened, setOpened] = useState(false);
  const [begun, setBegun] = useState<string | null>(null);
  const count = photos.length;
  if (start !== begun) {
    setBegun(start);
    if (start !== null) {
      const place = photos.findIndex(({ id }) => id === start);
      setOpened(true);
      setAt(Math.max(0, place));
    }
  }

  /** To a place in the strip, or to the photo with this id. */
  const go = (to: number | string, smooth: boolean) => {
    const box = strip.current!;
    const all = Array.from(box.children) as HTMLElement[];
    const place =
      typeof to === 'number'
        ? to
        : Math.max(
            0,
            all.findIndex(({ dataset }) => dataset.photo === to),
          );
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    box.scrollTo({
      left: place * box.clientWidth,
      behavior: smooth && !calm ? 'smooth' : 'instant',
    });
    setAt(place);
  };
  useEffect(() => {
    if (start === null) return viewer.current!.close();
    viewer.current!.showModal();
    first.current = requestAnimationFrame(() => go(start, false));
    return () => cancelAnimationFrame(first.current);
  }, [start]);
  useEffect(() => {
    if (next && viewer.current!.open) go(next.id, false);
  }, [next]);
  const step = (by: 1 | -1) => {
    const place = at + by;
    if (place < 0 || place >= count) return;
    // Somebody can be faster than the first frame, which would take them back.
    cancelAnimationFrame(first.current);
    go(place, true);
  };
  const shown = photos.at(Math.min(at, count - 1));

  return (
    <dialog
      ref={viewer}
      className={styles.viewer}
      aria-label="Photos"
      onClose={onClose}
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
          {Math.min(at + 1, count)} / {count}
        </span>
        {shown?.tool}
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
        ref={strip}
        className={styles.large}
        role="group"
        aria-label="Photo"
        tabIndex={0}
        onScroll={({ currentTarget }) => setAt(placeIn(currentTarget))}
      >
        {opened &&
          photos.map(({ id, picture }) => (
            <div key={id} data-photo={id}>
              {picture}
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
      {shown?.about && <footer>{shown.about}</footer>}
    </dialog>
  );
}
