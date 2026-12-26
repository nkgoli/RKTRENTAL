import { may, type Member } from '@/lib/auth/areas';
import { conditionPath } from '@/lib/condition/core';
import { depositPath } from '@/lib/deposits/core';
import {
  bookedDay,
  faceOf,
  looksOf,
  monthDay,
  movesOf,
  shortDay,
  usd,
  type Look,
  type Mark,
} from '@/lib/homes/look';
import { byNumber } from '@/lib/homes/plan';
import type { Building, Home, Homes } from '@/lib/homes/types';
import { dateFormat } from '@/lib/date-format';
import type { RepairStage } from '@/lib/maintenance/stages';
import { inboxPath, PLACE, type Waiting } from '@/lib/messages/core';

/** Everything that waits for the one who looks, and what comes next. */
export type Today = {
  /** Who that is, by what they may work on. */
  who: Member;
  homes: Homes;
  /** Leases that wait for their own signature. */
  toSign: { lease: string; home: string; who: string; sent: string }[];
  /** What tenants wrote and nobody has read yet, the newest first. */
  messages: Waiting[];
  /** What went wrong with the automatic emails. */
  trouble: string | null;
  /** Nothing has been rented out here yet. */
  starting: boolean;
  /** How far they are with taking rent online. Null where the server can't do that. */
  online: OnlineStep | null;
};

export type OnlineStep = {
  /** They have no account for it, Stripe waits for their details, or nothing is left to do. */
  step: 'new' | 'details' | 'done';
  /** The day by which Stripe needs them. */
  due: string | null;
};

export type Act = { label: string } & (
  | { href: string }
  | { form: { kind: 'reminder' } | { kind: 'repair'; repair: string; stage: RepairStage } }
);

export type Task = {
  /** The same for as long as it is about the same thing. */
  key: string;
  /** What comes first. */
  rank: number;
  /** Since when it waits, or when it comes: the earlier, the further up. */
  day: string;
  /** Nothing else than a home has a panel. */
  home: Home | null;
  /** What its panel is about. */
  look: Look;
  mark: Mark;
  what: string;
  /** The building, and who or what. */
  where: string[];
  when: string;
  act: Act | null;
  /** In the place of its button, once it is done. */
  done: string | null;
};

const DAY_MS = 86_400_000;
const at = (day: string) => Date.parse(day);
const daysFrom = (day: string, today: string) => Math.round((at(day) - at(today)) / DAY_MS);
export const addDays = (day: string, days: number) =>
  new Date(at(day) + days * DAY_MS).toISOString().slice(0, 10);
const weekday = dateFormat({ weekday: 'long' });

/** How long ago a day was, or its date once that says more. */
export function ago(day: string, today: string): string {
  const days = -daysFrom(day, today);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return days < 7 ? weekday(new Date(at(day))) : shortDay(day, today);
}

/** The day of something that comes. */
export function ahead(day: string, today: string): string {
  const days = daysFrom(day, today);
  if (days <= 0) return 'Today';
  return days === 1 ? 'Tomorrow' : bookedDay(day);
}

/** Leases that start or end within these days, visits and moves are worth knowing about today. */
export const AHEAD_DAYS = 30;

/** What waits, the most pressing first. */
const RANKS = [
  'urgent',
  'late',
  'message',
  'visited',
  'repair',
  'asked',
  'sign',
  'answered',
  'confirm',
  'deposit',
  'ended',
  'write',
  'draft',
  'applicants',
  'decline',
  'stripe',
  'mail',
] as const;
type Rank = (typeof RANKS)[number];
const count = (number: number, one: string) => `${number} ${one}${number === 1 ? '' : 's'}`;

/** What waits for somebody at one home, now and in the next days. */
function tasksAt(
  building: Building,
  home: Home,
  toSign: Today['toSign'],
  today: string,
  worksOn: Member,
): { now: Task[]; next: Task[] } {
  const now: Task[] = [];
  const next: Task[] = [];
  const looks = looksOf(worksOn);
  const { lease, starts, draft, chosen } = home;
  const who = home.people[0]?.name ?? '';
  const until = addDays(today, AHEAD_DAYS);
  const leasing = `/leasing?home=${home.id}`;
  const soon = (day: string | null | undefined): day is string =>
    Boolean(day && day >= today && day <= until);

  type About = Pick<Task, 'what'> & Partial<Task>;
  const task = (key: string, about: Look, day: string, more: About): Task => {
    // Who moves in or out is worth knowing also for whoever doesn't work with the leases.
    const look = looks.includes(about) ? about : looks[0];
    return {
      key: `${key}:${home.id}`,
      rank: 0,
      day,
      home,
      look,
      mark: faceOf(home, look, today).mark,
      where: [building.name, who].filter(Boolean),
      when: '',
      act: null,
      done: null,
      ...more,
    };
  };
  /** `day`: since when. */
  const waits = (rank: Rank, look: Look, day: string, about: About) =>
    now.push(task(rank, look, day, { rank: RANKS.indexOf(rank), when: ago(day, today), ...about }));
  const comes = (kind: string, look: Look, day: string, about: About) =>
    next.push(task(kind, look, day, { when: ahead(day, today), ...about }));

  for (const { id, title, urgent, status, bookedFor, vendor, since } of home.repairs) {
    const act = (label: string, stage: RepairStage): Act => ({
      label,
      form: { kind: 'repair', repair: id, stage },
    });
    const about = { key: `repair:${id}`, mark: urgent ? 'late' : 'fix', what: title } as const;
    const visit = { ...about, where: [building.name, vendor ?? who].filter(Boolean) };
    if (status === 'NEW' && !bookedFor)
      waits(urgent ? 'urgent' : 'repair', 'repairs', since, {
        ...about,
        act: act('Assign', 'BOOKED'),
      });
    else if (bookedFor && bookedFor < today)
      waits('visited', 'repairs', bookedFor, { ...visit, act: act('Done', 'DONE') });
    else if (soon(bookedFor)) comes('visit', 'repairs', bookedFor, visit);
  }

  for (const line of home.condition) {
    const { confirmed, closed } = line.progress ?? { confirmed: null, closed: true };
    const theirs = may(worksOn, 'LEASING', 'REPAIRS');
    if (theirs && !closed && confirmed?.TENANT && !confirmed.LANDLORD)
      waits('confirm', 'leases', confirmed.TENANT, {
        key: `condition:${line.leaseId}:${line.at}`,
        what: 'Condition to confirm',
        where: [building.name, line.who[0]].filter(Boolean),
        act: { label: 'Review', href: conditionPath('LANDLORD', line) },
      });
  }

  for (const { leaseId, who: tenants, left, due, cents, sent } of home.deposits) {
    if (sent) continue;
    const late = due !== null && due < today;
    waits(late ? 'late' : 'deposit', 'leases', due ?? left ?? today, {
      key: `deposit:${leaseId}`,
      mark: late ? 'late' : 'soon',
      what: `${usd(cents)} deposit to return`,
      where: [building.name, tenants[0]].filter(Boolean),
      ...(due && { when: `By ${monthDay(due)}` }),
      act: { label: 'Open', href: depositPath('LANDLORD', leaseId) },
    });
  }

  if (home.state === 'late') {
    const since = home.lateSince ?? today;
    const sent = home.reminded === today;
    waits('late', 'rent', since, {
      what: `${usd(home.openCents)} late`,
      when: count(-daysFrom(since, today), 'day'),
      act: sent ? null : { label: 'Remind', form: { kind: 'reminder' } },
      done: sent ? 'Sent' : null,
    });
  }

  for (const { lease: id, who: tenant, sent } of toSign)
    waits('sign', 'leases', sent, {
      key: `sign:${id}`,
      what: 'Lease to sign',
      where: [building.name, tenant].filter(Boolean),
      act: { label: 'Sign', href: `/sign/leases/${id}` },
    });
  // Nobody has signed for what comes after this lease, or for a vacant home.
  const open = !starts && !lease?.next && !toSign.length;
  if (open && draft && draft.from <= until)
    waits('draft', 'leases', draft.from, {
      what: 'Lease to finish',
      where: [building.name, draft.who].filter(Boolean),
      when: `From ${monthDay(draft.from)}`,
      act: { label: 'Open', href: `/leases/new?draft=${draft.id}` },
    });
  if (home.asked && !starts && !lease?.next)
    waits('asked', 'leases', home.asked.since, {
      what: count(home.asked.count, 'question'),
      where: [building.name, 'Listing'],
      act: { label: 'Answer', href: leasing },
    });
  if (open && !draft && (!lease || lease.leaves)) {
    if (chosen)
      waits('write', 'leases', chosen.on, {
        what: 'Lease to write',
        where: [building.name, chosen.who],
        act: { label: 'Open', href: leasing },
      });
    else if (home.applied)
      waits('applicants', 'leases', home.applied, {
        what: count(home.applicants, 'applicant'),
        where: [building.name, home.rentCents ? `${usd(home.rentCents)} a month` : ''].filter(
          Boolean,
        ),
        act: { label: home.applicants > 1 ? 'Compare' : 'Review', href: leasing },
      });
  }
  if (home.leftOver) {
    const { people, since } = home.leftOver;
    waits('decline', 'leases', since, {
      what: `${count(people.length, 'applicant')} to decline`,
      where: [building.name, people.length === 1 ? people[0].name : ''].filter(Boolean),
      act: { label: 'Decline', href: leasing },
    });
  }
  if (lease && open && !draft && !lease.leaves) {
    const { id, to, offer } = lease;
    if (offer?.answer === 'agreed')
      waits('answered', 'leases', offer.answered!, {
        what: 'New lease agreed',
        act: { label: 'Write lease', href: `/leases/new?renew=${id}` },
      });
    // Whoever stays from month to month after they said no has settled it.
    else if (offer?.answer && to)
      waits('answered', 'leases', offer.answered!, {
        what: 'New lease declined',
        act: { label: 'Open', href: leasing },
      });
    else if (to) {
      // Once they have an offer, it is their turn.
      const next = offer
        ? { done: 'Offered' }
        : { act: { label: 'Renew', href: leasing } satisfies Act };
      if (to < today) waits('ended', 'leases', to, { what: 'Lease ended', ...next });
      else if (soon(to)) comes('ends', 'leases', to, { what: 'Lease ends', ...next });
    }
  }

  if (lease?.leaves && lease.leaves < today) {
    if (may(worksOn, 'LEASING'))
      waits('ended', 'leases', lease.leaves, {
        what: 'Moved out',
        act: { label: 'Record', href: movesOf(home) },
      });
  } else if (soon(lease?.leaves)) comes('out', 'leases', lease.leaves, { what: 'Moves out' });
  const after = starts ?? (lease?.next && !lease.next.same ? lease.next : null);
  if (soon(after?.from))
    comes('in', 'leases', after!.from, {
      what: 'Moves in',
      where: [building.name, after!.who].filter(Boolean),
    });
  return { now, next };
}

const whereIs = (homes: Homes, id: string | undefined): [Building, Home] | undefined =>
  homes.buildings
    .flatMap((building) => building.homes.map((home): [Building, Home] => [building, home]))
    .find(([, home]) => home.id === id);

/** What waits now, the most pressing first, and what comes in the next days, by its day. */
export function tasksOf({ who, homes, toSign, messages, trouble, starting, online }: Today): {
  now: Task[];
  next: Task[];
} {
  const all = homes.buildings.flatMap((building) =>
    [...building.homes]
      .sort((a, b) => byNumber.compare(a.no, b.no))
      .map((home) =>
        tasksAt(
          building,
          home,
          toSign.filter((one) => one.home === home.id),
          homes.today,
          who,
        ),
      ),
  );
  const now = all.flatMap((tasks) => tasks.now);
  const add = (
    key: 'message' | 'stripe' | 'mail',
    about: Pick<Task, 'mark' | 'what' | 'where' | 'act'> & Partial<Task>,
  ) =>
    now.push({
      key,
      rank: RANKS.indexOf(key),
      day: '',
      home: null,
      look: looksOf(who)[0],
      when: '',
      done: null,
      ...about,
    });
  // However many there are, they are read in the same place.
  if (messages.length) {
    const [{ members, by, home, text }] = messages;
    const [building, theirs] = (!home?.left && whereIs(homes, home?.unitId)) || [];
    const day = messages.at(-1)!.at.slice(0, 10);
    const about = { mark: 'plain', day, when: ago(day, homes.today) } as const;
    if (messages.length === 1)
      add('message', {
        ...about,
        home: theirs ?? null,
        what: `Message from ${by}`,
        where: [building?.name ?? home?.name ?? '', text].filter(Boolean),
        act: { label: 'Reply', href: inboxPath('LANDLORD', members) },
      });
    else
      add('message', {
        ...about,
        what: 'New messages',
        where: [...new Set(messages.map(({ by }) => by))].slice(0, 5),
        act: { label: 'Read', href: PLACE.LANDLORD },
      });
  }
  // One of the first steps says the same.
  if (online?.step === 'details' && !starting)
    add('stripe', {
      mark: 'soon',
      what: 'Stripe needs your details',
      where: ['Online payments', online.due ? `By ${monthDay(online.due)}` : ''].filter(Boolean),
      act: { label: 'Open', href: '/payments/settings' },
    });
  if (trouble)
    add('mail', {
      mark: 'late',
      what: trouble,
      where: ['Automatic emails'],
      act: { label: 'Open', href: '/notifications/automatic' },
    });
  // Where they are alike, what has waited longest comes first.
  const inTurn = (a: Task, b: Task) => a.rank - b.rank || a.day.localeCompare(b.day);
  return { now: now.sort(inTurn), next: all.flatMap((tasks) => tasks.next).sort(inTurn) };
}

/** How much still waits. */
export const waitingIn = (now: readonly Task[]) => now.filter(({ act }) => act).length;

/** What was on the list when it was opened keeps its place there once it is done. */
export function withDone(before: readonly Task[], now: readonly Task[], homes: Homes): Task[] {
  const still = new Set(now.map(({ key }) => key));
  const known = new Map(homes.buildings.flatMap((one) => one.homes).map((one) => [one.id, one]));
  const done = before
    .filter(({ key }) => !still.has(key))
    .map((task): Task => {
      const { key, look, what } = task;
      const home = (task.home && known.get(task.home.id)) ?? null;
      const paid = key.startsWith('late:') && (home?.state === 'paid' || home?.state === 'way');
      const booked = home?.repairs.some(({ id }) => key === `repair:${id}`);
      return {
        ...task,
        home,
        mark: home ? faceOf(home, look, homes.today).mark : 'plain',
        what: paid ? what.replace(/ late$/, ' paid') : what,
        when: '',
        act: null,
        done: paid ? 'Paid' : booked ? 'Assigned' : 'Done',
      };
    });
  const places = new Map(before.map(({ key }, index) => [key, index]));
  const place = ({ key }: Task) => places.get(key) ?? before.length;
  return [...now, ...done].sort((a, b) => a.rank - b.rank || place(a) - place(b));
}
