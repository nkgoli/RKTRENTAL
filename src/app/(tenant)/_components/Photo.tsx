'use client';

import { useEffect, useRef, useState } from 'react';
import { Dialog } from '@/components/ui/Dialog';
import styles from '../tenant.module.css';

/** A photo that opens large. */
export function Photo({ src, alt }: { src: string; alt: string }) {
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const image = useRef<HTMLImageElement>(null);
  // It can fail before anything here listens.
  useEffect(() => {
    if (image.current?.complete && image.current.naturalWidth === 0) setFailed(true);
  }, []);
  if (failed)
    return (
      <span className={styles.photo} role="img" aria-label={`${alt} — photo unavailable`}>
        Photo unavailable
      </span>
    );
  return (
    <>
      <button
        type="button"
        className={styles.photo}
        aria-label={`View ${alt}`}
        onClick={() => setOpen(true)}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img ref={image} src={src} alt={alt} loading="lazy" onError={() => setFailed(true)} />
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} title={alt} size="lg">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className={styles.large} src={src} alt="" />
      </Dialog>
    </>
  );
}
