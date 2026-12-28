'use client';
import { useState, type ReactNode } from 'react';
import { Button } from '@/components/ui';
import styles from '../tenants.module.css';

/** Entries shown at first. */
const LATEST = 5;

/** A tenant's history: the latest entries, and the older ones on request. */
export function Timeline({ entries }: { entries: ReactNode[] }) {
  const [all, setAll] = useState(false);
  // A single older entry takes the place of the button.
  const long = entries.length > LATEST + 1;
  return (
    <>
      <ol className={styles.timeline} data-activity tabIndex={-1}>
        {long && !all ? entries.slice(0, LATEST) : entries}
      </ol>
      {long && (
        <Button
          className={styles.timelineToggle}
          variant="ghost"
          size="sm"
          onClick={() => setAll(!all)}
          aria-expanded={all}
        >
          {all ? 'Show fewer' : `Show all ${entries.length}`}
        </Button>
      )}
    </>
  );
}
