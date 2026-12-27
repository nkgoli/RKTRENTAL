'use client';

import { useClock } from '@/components/messages/when';

/** When something happened, in the reader's own time once the browser knows it. */
export function LocalTime({ value, dateOnly }: { value: string; dateOnly?: boolean }) {
  const known = useClock();
  return (
    <time dateTime={value}>
      {new Date(value).toLocaleString('en-US', {
        dateStyle: 'medium',
        ...(known ? { timeStyle: dateOnly ? undefined : 'short' } : { timeZone: 'UTC' }),
      })}
    </time>
  );
}
