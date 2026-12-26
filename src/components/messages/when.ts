import { useSyncExternalStore } from 'react';

const never = () => () => {};
/** Whether the page knows the clock of whoever reads it. The server doesn't. */
export const useClock = () =>
  useSyncExternalStore(
    never,
    () => true,
    () => false,
  );

// A formatter takes far longer to build than to use. These go by the reader's own time.
const written = (options: Intl.DateTimeFormatOptions) => {
  let format: Intl.DateTimeFormat | undefined;
  return (date: Date) => (format ??= new Intl.DateTimeFormat('en-US', options)).format(date);
};
const clock = written({ hour: 'numeric', minute: '2-digit' });
const weekday = written({ weekday: 'long' });
const day = written({ month: 'short', day: 'numeric' });
const dayOfWeek = written({ weekday: 'short', month: 'short', day: 'numeric' });
const dayAndYear = written({ month: 'short', day: 'numeric', year: 'numeric' });

/** The same for everything on one day. */
export const dayKey = (at: string) => new Date(at).toDateString();
export const timeOf = (at: string) => clock(new Date(at));

/** How many midnights ago it was. */
function daysAgo(date: Date, now: Date): number {
  const midnight = (of: Date) => new Date(of.getFullYear(), of.getMonth(), of.getDate()).getTime();
  return Math.round((midnight(now) - midnight(date)) / 86_400_000);
}

/** A day, above what was written on it. */
export function dayOf(at: string, now: Date): string {
  const date = new Date(at);
  const ago = daysAgo(date, now);
  if (ago === 0) return 'Today';
  if (ago === 1) return 'Yesterday';
  return date.getFullYear() === now.getFullYear() ? dayOfWeek(date) : dayAndYear(date);
}

/** When something was, in a list: the closer it is, the more exact. */
export function shortTime(at: string, now: Date): string {
  const date = new Date(at);
  const ago = daysAgo(date, now);
  if (ago <= 0) return clock(date);
  if (ago === 1) return 'Yesterday';
  if (ago < 7) return weekday(date);
  return date.getFullYear() === now.getFullYear() ? day(date) : dayAndYear(date);
}

/** A moment, wherever it stands by itself. */
export const momentOf = (at: string, now: Date) => `${dayOf(at, now)}, ${timeOf(at)}`;
