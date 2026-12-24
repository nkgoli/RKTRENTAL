/**
 * One way of writing a date, which is a day in UTC everywhere in the app. A formatter takes far longer
 * to build than to use, and a ledger has thousands of dates, so each way of writing one is built once.
 */
export function dateFormat(options: Intl.DateTimeFormatOptions): (date: Date) => string {
  const format = new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' });
  // Like toLocaleDateString: format() would throw, and take the whole page with it.
  return (date) => (Number.isNaN(date.getTime()) ? 'Invalid Date' : format.format(date));
}
