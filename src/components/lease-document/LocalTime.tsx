'use client';

import { useEffect, useState } from 'react';

const day = (value: string) =>
  new Date(value).toLocaleDateString('en-US', { dateStyle: 'medium', timeZone: 'UTC' });

/** When something happened, in the reader's own time once the browser knows it. */
export function LocalTime({ value, dateOnly }: { value: string; dateOnly?: boolean }) {
  const [text, setText] = useState(() => day(value));
  useEffect(
    () =>
      setText(
        new Date(value).toLocaleString('en-US', {
          dateStyle: 'medium',
          timeStyle: dateOnly ? undefined : 'short',
        }),
      ),
    [value, dateOnly],
  );
  return <time dateTime={value}>{text}</time>;
}
