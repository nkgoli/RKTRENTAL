/**
 * The day it is where somebody reads. Moments are kept in UTC, where an American evening is tomorrow
 * already. The browser says in which time zone it is (`components/shell/ReaderZone`), and the session
 * has it as `zone`. "Today", "Yesterday" and the dates of moments go by it. Which rent is due or late,
 * and whether a lease is over, don't: days in UTC decide that, the same for everybody.
 */
export const ZONE_COOKIE = 'rr_zone';

const HALF_DAY_MS = 43_200_000;
/** More than there are, so that made-up spellings of them don't add up. */
const MOST = 500;
// A formatter takes far longer to build than to use.
const formats = new Map<string, Intl.DateTimeFormat>();

function formatOf(zone: string): Intl.DateTimeFormat | null {
  const known = formats.get(zone);
  if (known) return known;
  try {
    const format = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      ...{ year: 'numeric', month: '2-digit', day: '2-digit' },
    });
    if (formats.size >= MOST) formats.clear();
    formats.set(zone, format);
    return format;
  } catch {
    // There is none of that name. Browsers learn of a new one before this server does.
    return null;
  }
}

/** The time zone a browser named, if there is such a one. */
export const zoneFrom = (named: string | undefined): string | undefined =>
  named && formatOf(named) ? named : undefined;

/** "2026-12-29": the day it is there now. Without a time zone it is the one in UTC. */
export function todayIn(zone: string | undefined, now = new Date()): string {
  const format = zone && formatOf(zone);
  if (!format) return now.toISOString().slice(0, 10);
  const parts = new Map(format.formatToParts(now).map(({ type, value }) => [type, value]));
  return [parts.get('year'), parts.get('month'), parts.get('day')].join('-');
}

/**
 * The day something happened there. One that somebody typed is kept at midnight or at noon in UTC, and
 * is that day everywhere: nothing happens at either to the millisecond.
 */
export const dayIn = (zone: string | undefined, moment: Date): string =>
  todayIn(moment.getTime() % HALF_DAY_MS ? zone : undefined, moment);

/** The same as a date like those of a lease, which are written in UTC everywhere in the app. */
export const dateIn = (zone: string | undefined, moment: Date): Date =>
  new Date(dayIn(zone, moment));
