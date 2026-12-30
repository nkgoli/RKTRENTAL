'use client';

import { useState, type ReactNode } from 'react';
import { Button } from '../ui';
import look from './look.module.css';

/** As many as it shows at first. */
const FIRST = 5;

/** What was written or has happened, the latest first, and the older ones on request. */
export function Latest({ entries, className }: { entries: ReactNode[]; className?: string }) {
  const [all, setAll] = useState(false);
  // A single older one takes the place of the button.
  const long = entries.length > FIRST + 1;
  return (
    <>
      <ol className={className}>{long && !all ? entries.slice(0, FIRST) : entries}</ol>
      {long && (
        <Button
          className={look.older}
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
