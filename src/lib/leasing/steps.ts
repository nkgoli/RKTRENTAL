import { dateFormat } from '@/lib/date-format';
import {
  endsSoonBy,
  faceOf,
  fullDay,
  lastDayOf,
  monthDay,
  MONTHLY,
  usd,
  type Mark,
} from '@/lib/homes/look';
import { byNumber } from '@/lib/homes/plan';
import type { Home, Person } from '@/lib/homes/types';
import type { Question } from '@/lib/listings/questions';
import { ago } from '@/lib/today/tasks';
import type { Applicant, Leasing, Opening, Paper, Rules } from './types';

/** How far a home is on its way to new tenants, or a lease to the next one. */

export const STEPS = {
  fill: ['Vacant', 'Applied', 'Chosen', 'Lease', 'Moving in'],
  renew: ['Ending', 'Offered', 'Agreed', 'Lease', 'Renewed'],
} as const;
export const TITLES = { fill: 'To fill', renew: 'To renew' } as const;

type Living = Pick<Home, 'state' | 'lease' | 'draft' | 'listed'>;

/** Nobody lives there, or not for much longer. What is still offered to everybody stays in sight. */
export function isToFill({ state, lease, draft, listed }: Living): boolean {
  if (state === 'vacant' || !lease || listed) return true;
  if (lease.next) return !lease.next.same;
  return Boolean(lease.leaves || (draft && !draft.renews));
}

/** Its tenants stay, and there is something to agree on with them. */
export function isToRenew(home: Living, today: string): boolean {
  const { lease, draft } = home;
  if (isToFill(home) || !lease) return false;
  if (lease.next || draft) return true;
  // Whoever stays from month to month after they said no has settled it.
  if (lease.offer) return Boolean(lease.to) || lease.offer.answer !== 'declined';
  return Boolean(lease.to && lease.to <= endsSoonBy(today));
}

const DAY = 86_400_000;
const endMonth = dateFormat({ month: 'short', year: 'numeric' });
/** "Feb 28", with its year once that isn't clear any more. */
export const nearDay = (day: string, today: string) =>
  Math.abs(Date.parse(day) - Date.parse(today)) < 300 * DAY ? monthDay(day) : fullDay(day);

const andMore = (names: string[]) =>
  names.length > 1 ? `${names[0]} +${names.length - 1}` : (names[0] ?? '');
export const chosenOf = (applicants: readonly Applicant[]) =>
  applicants.filter(({ chosen }) => chosen);

/** How the next lease stands: in a word under its step, and in a few in the panel's head. */
export function paperText({ state, signed, of }: Pick<Paper, 'state' | 'signed' | 'of'>) {
  if (state === 'draft') return { word: 'Draft', status: 'Lease to finish' };
  const word =
    state === 'unsent'
      ? 'Not sent'
      : state === 'declined'
        ? 'Declined'
        : state === 'sent' && signed
          ? `${signed} of ${of} signed`
          : state === 'sent'
            ? 'Sent'
            : 'Signed';
  return { word, status: word };
}
/** Where a lease is written or read. */
export const paperHref = ({ id, state }: Pick<Paper, 'id' | 'state'>) =>
  state === 'draft' ? `/leases/new?draft=${id}` : `/leases/${id}`;

export type Act =
  | { kind: 'link'; label: string; href: string }
  /** Something to do in the panel, or without it. */
  | {
      kind: 'list' | 'invite' | 'questions' | 'compare' | 'decline' | 'offer' | 'write' | 'remind';
      label: string;
    };

export type Row = {
  opening: Opening;
  /** The step it is at. */
  at: 0 | 1 | 2 | 3 | 4;
  /** Under that step. */
  text: string;
  /** In the panel's head. */
  status: string;
  /** Under the building's name. */
  who: string;
  mark: Mark;
  act: Act | null;
  /** In the place of its button, once that is done. */
  done: string | null;
  /** What comes first is the most pressing. */
  day: string;
};

type Stand = Pick<Row, 'at' | 'text' | 'status'> & { act?: Act | null; done?: string | null };

const counted = (count: number, word: string) => `${count} ${count === 1 ? word : `${word}s`}`;
export const waitingOf = (questions: readonly Question[]) =>
  questions.filter(({ answered }) => !answered);

function fillStand(
  { home, applicants, invited, paper, free, listing, questions }: Opening,
  today: string,
): Stand {
  if (paper) {
    const { word, status } = paperText(paper);
    if (paper.state === 'signed') {
      const day = nearDay(paper.from, today);
      return {
        at: 4,
        text: day,
        status: `${paper.from > today ? 'Moves' : 'Moved'} in ${day}`,
        // Others wait for an answer still.
        act: home.leftOver && { kind: 'decline', label: 'Decline' },
      };
    }
    return { at: 3, text: word, status, act: openLease(paper) };
  }
  const [first] = chosenOf(applicants);
  if (first)
    return {
      at: 2,
      text: ago(first.chosen!, today),
      status: 'Chosen',
      act: { kind: 'write', label: 'Write lease' },
    };
  const count = applicants.length;
  if (count) {
    const text = counted(count, 'applicant');
    const act: Act = { kind: 'compare', label: count === 1 ? 'Review' : 'Compare' };
    return { at: 1, text, status: text, act };
  }
  const waiting = waitingOf(questions).length;
  const asked = invited.filter(({ state }) => state !== 'expired').length;
  const coming = free && free > today ? nearDay(free, today) : '';
  const news = [
    listing && 'Listed',
    waiting ? counted(waiting, 'question') : asked ? `${asked} invited` : null,
  ].filter(Boolean);
  return {
    at: 0,
    text: news.length
      ? news.join(' · ')
      : coming
        ? `From ${coming}`
        : free
          ? `Since ${nearDay(free, today)}`
          : 'Vacant',
    status: coming ? `Free ${coming}` : 'Vacant',
    act: waiting
      ? { kind: 'questions', label: 'Answer' }
      : listing
        ? { kind: 'invite', label: 'Invite' }
        : { kind: 'list', label: 'List' },
  };
}

const openLease = (paper: Paper): Act => ({
  kind: 'link',
  label: 'Open lease',
  href: paperHref(paper),
});

function renewStand({ home, paper }: Opening, today: string): Stand {
  const { id, to, offer } = home.lease!;
  if (paper) {
    const { word, status } = paperText(paper);
    if (paper.state === 'signed')
      return {
        at: 4,
        text: paper.to ? `To ${endMonth(new Date(paper.to))}` : MONTHLY,
        status: 'Renewed',
      };
    return { at: 3, text: word, status, act: openLease(paper) };
  }
  if (offer?.answer === 'agreed')
    return {
      at: 2,
      text: ago(offer.answered!, today),
      status: 'Agreed',
      act: { kind: 'link', label: 'Write lease', href: `/leases/new?renew=${id}` },
    };
  if (offer?.answer === 'declined')
    return {
      at: 1,
      text: 'Declined',
      status: 'Declined',
      act: { kind: 'offer', label: 'Offer again' },
    };
  if (offer) {
    const told = offer.reminded === today;
    return {
      at: 1,
      text: ago(offer.sent, today),
      status: 'Offered',
      act: told ? null : { kind: 'remind', label: 'Remind' },
      done: told ? 'Reminded' : null,
    };
  }
  const day = to && nearDay(to, today);
  return {
    at: 0,
    text: day ?? MONTHLY,
    status: day ? `${to! < today ? 'Ended' : 'Ends'} ${day}` : 'Month to month',
    act: { kind: 'offer', label: 'Offer' },
  };
}

const peopleOf = (people: readonly Pick<Person, 'name'>[]) =>
  andMore(people.map(({ name }) => name));

export function rowOf(opening: Opening, today: string): Row {
  const { group, home, paper, applicants, askCents, free } = opening;
  const stand = group === 'fill' ? fillStand(opening, today) : renewStand(opening, today);
  const finished = stand.at === 4;
  const who =
    group === 'renew'
      ? peopleOf(home.people)
      : (paper?.who ?? '') ||
        peopleOf(chosenOf(applicants)) ||
        (askCents ? `${usd(askCents)} a month` : 'No rent set');
  return {
    opening,
    act: null,
    done: null,
    ...stand,
    who,
    mark: finished
      ? 'paid'
      : group === 'renew'
        ? faceOf(home, 'leases', today).mark
        : home.state === 'vacant'
          ? 'vacant'
          : 'ends',
    day: (finished ? paper!.from : group === 'fill' ? free : lastDayOf(home)) ?? '',
  };
}

/** The rows of one group, the most pressing first and what is finished last. */
export function rowsOf(
  { openings, today }: Pick<Leasing, 'openings' | 'today'>,
  group: Opening['group'],
) {
  return openings
    .filter((opening) => opening.group === group)
    .map((opening) => rowOf(opening, today))
    .sort(
      (a, b) =>
        Number(a.at === 4) - Number(b.at === 4) ||
        a.day.localeCompare(b.day) ||
        byNumber.compare(a.opening.home.name, b.opening.home.name),
    );
}

export type Fact = {
  label: string;
  /** One for each applicant. What needs a look is `bad`. */
  values: { text: string; bad: boolean }[];
};

const times = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
/** How often their income pays the rent, never rounded up. */
export const incomeTimes = (incomeCents: number, rentCents: number) =>
  `${times.format(Math.floor((incomeCents / rentCents) * 10) / 10)}× rent`;

type Measured = Pick<Applicant, 'incomeCents' | 'credit' | 'background' | 'evictions'>;

/** What about an applicant falls short of the rules, or was found by a check. */
export function shortOf(
  { incomeCents, credit, background, evictions }: Measured,
  askCents: number,
  rules: Rules,
) {
  return {
    income: Boolean(
      incomeCents !== null && rules.incomeTimes && incomeCents < askCents * rules.incomeTimes,
    ),
    credit: Boolean(credit !== null && rules.credit && credit < rules.credit),
    background: background === 'review',
    evictions: evictions === 'review',
  };
}

const FOUND = { clear: 'Clear', review: 'Review' } as const;

/** The applicants beside each other. What nobody has said anything about is left out. */
export function factsOf(
  applicants: readonly Applicant[],
  { askCents, rules, today }: { askCents: number; rules: Rules; today: string },
): Fact[] {
  const fact = (
    label: string,
    value: (one: Applicant) => string | null,
    key?: keyof ReturnType<typeof shortOf>,
  ): Fact => ({
    label,
    values: applicants.map((one) => ({
      text: value(one) ?? '',
      bad: Boolean(key && shortOf(one, askCents, rules)[key]),
    })),
  });
  return [
    fact(
      'Income',
      ({ incomeCents }) =>
        incomeCents === null
          ? null
          : askCents
            ? incomeTimes(incomeCents, askCents)
            : usd(incomeCents),
      'income',
    ),
    fact(
      'Credit',
      ({ credit, stage }) => credit?.toString() ?? (stage === 'screening' ? 'Waiting' : null),
      'credit',
    ),
    fact('Background', ({ background }) => background && FOUND[background], 'background'),
    fact('Evictions', ({ evictions }) => evictions && FOUND[evictions], 'evictions'),
    fact('Moves in', ({ movesIn }) => movesIn && nearDay(movesIn, today)),
    fact('Applied', ({ applied }) => nearDay(applied, today)),
  ].filter(({ values }) => values.some(({ text }) => text));
}

/** In how many of the last twelve months the rent came in time. */
export function onTime({ year }: Pick<Home, 'year'>): { good: number; of: number } {
  const good = year.filter((mark) => mark === 'paid').length;
  return { good, of: good + year.filter((mark) => mark === 'slow' || mark === 'late').length };
}

/** How much wider than the market itself its scale gets for a rent outside of it. */
const OUTSIDE = 1.5;

/**
 * The market on a scale from 0 to 100, and a rent on the same one. A rent outside of it stands at
 * the end of the scale; one far outside does not make the market too small to read.
 */
export function marketScale(cents: number, low: number, high: number) {
  const wide = high - low;
  if (cents > 0 && cents < low) {
    const before = Math.min(low - cents, wide * OUTSIDE);
    return { from: (before / (before + wide)) * 100, to: 100, at: 0 };
  }
  if (cents > high) {
    const after = Math.min(cents - high, wide * OUTSIDE);
    return { from: 0, to: (wide / (wide + after)) * 100, at: 100 };
  }
  return { from: 0, to: 100, at: cents > 0 ? ((cents - low) / wide) * 100 : null };
}
