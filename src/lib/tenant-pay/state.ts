import { dateFormat } from '@/lib/date-format';
import {
  firstDueBy,
  formatUsd,
  graceEnd,
  isOverdue,
  startOfUtcDay,
  type Cents,
} from '@/lib/ledger/core';
import { dateIn } from '@/lib/reader-day';
import { monthLabel, namesOf, type AmountDue } from './core';

/** How a tenant stands with the rent: a color, a few words, and what there is to pay. */
export type RentState = {
  mark: 'paid' | 'way' | 'late' | 'soon' | 'plain';
  title: string;
  /** Under the title. Can be empty. */
  line: string;
  /** What the button says; null when there is nothing to pay. */
  pay: string | null;
};

const DAY_MS = 86_400_000;
const thisYear = dateFormat({ month: 'long', day: 'numeric' });
const anyYear = dateFormat({ month: 'long', day: 'numeric', year: 'numeric' });
/** "February 1", with its year when that isn't clear by itself. */
export const nearDay = (date: Date, now: Date): string =>
  Math.abs(date.getTime() - now.getTime()) > 300 * DAY_MS ? anyYear(date) : thisYear(date);

/** The next rent, before the ledger has it. */
type Next = { dueDate: Date; amountCents: Cents } | null;

/** "Autopay: $1,850 on January 1", also for somebody they live with. */
export const autopayText = (
  { who, cents, on }: { who: string | null; cents: Cents; on: Date },
  now: Date,
): string =>
  `${who ? `${who}’s autopay` : 'Autopay'}: ${formatUsd(cents)} ${on <= startOfUtcDay(now) ? 'today' : `on ${nearDay(on, now)}`}`;

export function rentState(
  {
    amountDue: { lines, totalDueCents, pendingCents },
    graceDays,
    over,
    settled,
    next,
    autopay,
    online,
  }: {
    amountDue: Pick<AmountDue, 'lines' | 'totalDueCents' | 'pendingCents'>;
    graceDays: number;
    /** They have moved out: this is what is left of it. */
    over: boolean;
    settled: { dueDate: Date; way: boolean } | null;
    next: Next;
    /** What it pays next is said below this. */
    autopay?: { next: readonly unknown[] };
    /** Null while nobody takes payments in the app: there is no button then. */
    online?: object | null;
  },
  now: Date,
  /** Where somebody reads of it. What is due, and late, goes by the day in UTC. */
  zone?: string,
): RentState {
  const today = startOfUtcDay(now);
  const day = (date: Date) => nearDay(date, now);
  const sent = formatUsd(pendingCents);
  const last = settled && monthLabel(settled.dueDate);
  // What is on its way isn't asked for again.
  const open = lines.filter(({ leftCents }) => leftCents > 0);
  if (!open.length) {
    if (over)
      return pendingCents > 0
        ? { mark: 'way', title: `${sent} is on its way`, line: '', pay: null }
        : { mark: 'paid', title: 'All paid', line: '', pay: null };
    const ahead = autopay?.next.length
      ? ''
      : next && `Next: ${formatUsd(next.amountCents)} on ${day(next.dueDate)}`;
    if (!last) return { mark: 'plain', title: 'Nothing due', line: ahead ?? '', pay: null };
    return settled.way
      ? { mark: 'way', title: `${last} is on its way`, line: `${sent} from your bank`, pay: null }
      : {
          mark: 'paid',
          title: `${last} is paid`,
          line: ahead ?? 'Nothing else is due',
          pay: null,
        };
  }
  const [first] = open;
  const by = firstDueBy(open)!;
  const amount = formatUsd(totalDueCents);
  const isRent = open.length === 1 && first.kind === 'RENT' && !first.byHand;
  const rent = isRent ? monthLabel(first.dueDate) : null;
  const what = namesOf(open.map(({ label }) => label));
  const pay = online === null ? null : `Pay ${rent ?? amount}`;
  const late = open.filter((line) => isOverdue(line, graceDays, now)).length;
  if (over)
    return { mark: late ? 'late' : 'soon', title: `${amount} left to pay`, line: what, pay };
  if (late)
    return rent
      ? {
          mark: 'late',
          title: `${rent} is late`,
          line: `${amount} was due ${day(by)}`,
          pay,
        }
      : {
          mark: 'late',
          title: `${amount} is ${late === open.length ? 'late' : 'due'}`,
          line: what,
          pay,
        };
  if (first.dueDate <= today) {
    const until = graceEnd(first, graceDays);
    const when = until <= dateIn(zone, now) ? 'today' : `by ${day(until)}`;
    return {
      mark: 'soon',
      title: `${rent ?? amount} is due`,
      line: rent ? `${amount} ${when}` : what,
      pay,
    };
  }
  // All of it is still to come.
  return last
    ? {
        mark: settled.way ? 'way' : 'paid',
        title: `${last} is ${settled.way ? 'on its way' : 'paid'}`,
        line: `Next: ${amount} on ${day(by)}`,
        pay,
      }
    : { mark: 'plain', title: `${amount} due ${day(by)}`, line: what, pay };
}
