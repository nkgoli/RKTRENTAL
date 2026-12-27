'use client';

import { useEffect, useRef } from 'react';
import { Alert } from '@/components/ui';
import { usd } from '@/lib/homes/look';
import styles from './terms.module.css';

type Owed = { name?: string; before: number; after: number };

const text = (cents: number) => (cents < 0 ? `${usd(-cents)} credit` : usd(cents));

/** What saving something does to the money that is owed today. It is read before anything is saved. */
export function OwedToday({
  owed,
}: {
  /** Null for whoever doesn't see what is paid. */
  owed: readonly Owed[] | null;
}) {
  const asked = useRef<HTMLDivElement>(null);
  useEffect(() => asked.current?.focus(), []);
  return (
    <div ref={asked} className={styles.asked} tabIndex={-1}>
      <Alert tone="warning">
        {owed ? (
          <div>
            {owed.map(({ name, before, after }, index) => (
              <div key={index}>
                Owed today{name && ` by ${name}`}: {text(before)} → {text(after)}
              </div>
            ))}
          </div>
        ) : (
          'This changes rent that was charged already.'
        )}
      </Alert>
    </div>
  );
}
