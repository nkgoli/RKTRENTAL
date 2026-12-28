import { may, type Area, type Member } from '@/lib/auth/areas';
import { dateFormat } from '@/lib/date-format';
import { formatUsd } from '@/lib/ledger/core';
import { WHOLE, whereLabel } from '@/lib/maintenance/where';
import { byNumber } from './plan';
import type { Autopay, Building, Home, Homes, MonthMark, OpenRepair, Site } from './types';

/** What the homes are looked at for. */
export const LOOKS = ['rent', 'leases', 'repairs'] as const;
export type Look = (typeof LOOKS)[number];
const WHOSE: Record<Look, Area> = { rent: 'MONEY', leases: 'LEASING', repairs: 'REPAIRS' };
/** What somebody looks at them for. The first is what they see at first. */
export const looksOf = (who: Member): Look[] => LOOKS.filter((look) => may(who, WHOSE[look]));
/** What stands for it in an address: nothing for the one they see at first. */
export const lookIn = (who: Member, look: Look): Look | '' =>
  look === looksOf(who)[0] ? '' : look;
/** What an address says they look at. */
export const lookFrom = (who: Member, value: string): Look => {
  const looks = looksOf(who);
  return looks.find((look) => look === value) ?? looks[0];
};

/** A colour, by what it means. It is the same everywhere in the app. */
export type Mark = 'paid' | 'way' | 'late' | 'ends' | 'soon' | 'fix' | 'vacant' | 'plain' | 'ink';

/** What the homes can be counted and picked out by. */
export type Kind =
  'paid' | 'way' | 'due' | 'late' | 'vacant' | 'ends' | 'soon' | 'monthly' | 'urgent' | 'open';

export type Face = {
  mark: Mark;
  /** The first of `kindsOf`. */
  kind: Kind | null;
  /** Beside the number: an amount or a month. */
  value: string;
  icon: 'check' | 'way' | 'fix' | null;
  /** Under the number: who lives there, or what is broken. */
  who: string;
};

export const usd = (cents: number) =>
  cents % 100
    ? formatUsd(cents)
    : (cents / 100).toLocaleString('en-US', {
        style: 'currency',
        currency: 'USD',
        maximumFractionDigits: 0,
      });
export const homesText = (count: number) => `${count} ${count === 1 ? 'home' : 'homes'}`;
/** Where there is little room: without the cents, unless there is nothing else. */
export const dollars = (cents: number) =>
  usd(Math.abs(cents) < 100 ? cents : Math.round(cents / 100) * 100);

const at = (day: string) => new Date(`${day}T00:00:00.000Z`);
const shortMonth = dateFormat({ month: 'short' });
const longMonth = dateFormat({ month: 'long' });
/** "Mar ’27" */
export const monthYear = (day: string) => `${shortMonth(at(day))} ’${day.slice(2, 4)}`;
/** "December", of "2026-12". */
export const monthName = (month: string) => longMonth(at(`${month}-01`));
const plain = dateFormat({ month: 'short', day: 'numeric' });
const full = dateFormat({ month: 'short', day: 'numeric', year: 'numeric' });
const weekday = dateFormat({ weekday: 'short', month: 'short', day: 'numeric' });
/** "Mar 31" */
export const monthDay = (day: string) => plain(at(day));
export const fullDay = (day: string) => full(at(day));
/** "Mar 31", with its year when it isn't this one. */
export const shortDay = (day: string, today: string) =>
  day.slice(0, 4) === today.slice(0, 4) ? monthDay(day) : fullDay(day);
/** The same for a day to come, where there is little room: within a year each comes only once. */
export const comingDay = (day: string, today: string) =>
  day < `${Number(today.slice(0, 4)) + 1}${today.slice(4)}` ? monthDay(day) : fullDay(day);
/** "Wed, Jan 6" */
export const bookedDay = (day: string) => weekday(at(day));

/** The last day of the month that comes so many months after this one. */
export function monthEnd(today: string, months: number): string {
  const [year, month] = today.split('-').map(Number);
  return new Date(Date.UTC(year, month + months, 0)).toISOString().slice(0, 10);
}

/** Leases that end in this month or the two after it need a decision; the three after those can wait. */
export const endsSoonBy = (today: string) => monthEnd(today, 2);
export const endsLaterBy = (today: string) => monthEnd(today, 5);

/** A lease that goes on from month to month, where a date would stand. */
export const MONTHLY = 'Monthly';

/** When a home's tenants go, as far as is known: null while they stay from month to month. */
export const lastDayOf = ({ lease }: Pick<Home, 'lease'>): string | null =>
  lease?.next?.same ? lease.next.to : (lease?.to ?? null);

function leaseKind(home: Pick<Home, 'lease'>, today: string): Kind | null {
  const { lease } = home;
  if (!lease) return null;
  // Renewed, or already let to somebody else: nobody has to do anything.
  if (lease.next) return null;
  if (!lease.to) return 'monthly';
  if (lease.to <= endsSoonBy(today)) return 'ends';
  return lease.to <= endsLaterBy(today) ? 'soon' : null;
}

/** Everything a home, or a building on its own, counts as for one look. */
export function kindsOf(
  home: Pick<Home, 'state' | 'lease' | 'repairs'> | Site,
  look: Look,
  today: string,
): Kind[] {
  if (look === 'repairs')
    return [
      ...(home.repairs.some(({ urgent }) => urgent) ? (['urgent'] as const) : []),
      ...(home.repairs.some(({ urgent }) => !urgent) ? (['open'] as const) : []),
    ];
  if ('whole' in home) return [];
  if (home.state === 'vacant') return ['vacant'];
  if (look === 'leases') return [leaseKind(home, today) ?? []].flat();
  return home.state === 'none' ? [] : [home.state];
}

const MARKS: Record<Kind, Mark> = {
  paid: 'paid',
  way: 'way',
  due: 'plain',
  late: 'late',
  vacant: 'vacant',
  ends: 'ends',
  soon: 'soon',
  monthly: 'way',
  urgent: 'late',
  open: 'fix',
};
export const markOf = (kind: Kind | null): Mark => (kind ? MARKS[kind] : 'plain');

/** The name they are known by in a list: the last one. */
export const lastName = (name: string) => name.trim().split(/\s+/).at(-1) ?? '';

/** The name they are called by. */
export const firstName = (name: string) => name.trim().split(/\s+/)[0];

/** Whether it is a home, and not a building on its own. */
export const isHome = (one: Home | Site): one is Home => !('whole' in one);

/** The repair that is named where there is room for only one. */
export const firstRepair = ({ repairs }: Pick<Site, 'repairs'>): OpenRepair | undefined =>
  repairs.find(({ urgent }) => urgent) ?? repairs[0];

/** What the tile of a home shows, or of a building on its own. */
export function faceOf(home: Home | Site, look: Look, today: string): Face {
  const kind = kindsOf(home, look, today)[0] ?? null;
  const plain: Face = { mark: markOf(kind), kind, value: '', icon: null, who: '' };
  const repair = look === 'repairs' && firstRepair(home);
  if (repair) return { ...plain, icon: 'fix', who: repair.title };
  if (!isHome(home)) return plain;
  const vacant = home.state === 'vacant';
  const who = vacant
    ? home.starts
      ? `From ${comingDay(home.starts.from, today)}`
      : 'Vacant'
    : lastName(home.people[0]?.name ?? '');
  const face = { ...plain, who };
  if (look === 'repairs') return vacant ? { ...face, mark: 'vacant' } : face;
  if (vacant) return face;
  if (look === 'leases') {
    const last = lastDayOf(home);
    return { ...face, value: last ? monthYear(last) : MONTHLY };
  }
  if (kind === 'paid') return { ...face, icon: 'check' };
  if (kind === 'way') return { ...face, icon: 'way' };
  return { ...face, value: kind ? dollars(home.openCents) : '' };
}

/** Where it is written down that they have moved out. */
export const movesOf = ({ people }: Pick<Home, 'people'>) => `/tenants/${people[0]?.id}#move-dates`;

const inOrder = (homes: Home[]) => [...homes].sort((a, b) => byNumber.compare(a.no, b.no));
/** Every home, building by building and in the order of their numbers. */
export const allHomes = ({ buildings }: Pick<Homes, 'buildings'>): Home[] =>
  buildings.flatMap(({ homes }) => inOrder(homes));
/** Everything that something can be broken in: each building on its own, then its homes. */
export const allPlaces = ({
  buildings,
  bare,
}: Pick<Homes, 'buildings' | 'bare'>): (Home | Site)[] => [
  ...buildings.flatMap((building) => [building, ...inOrder(building.homes)]),
  ...bare,
];

export type Count = { kind: Kind; mark: Mark; label: string; brief: string; count: number };

/** The counts above the homes. Each picks out its homes. */
export function countsOf(homes: Homes, look: Look): Count[] {
  const all = allHomes(homes);
  const { today } = homes;
  const count = (kind: Kind, label: string, brief = label): Count => ({
    kind,
    mark: markOf(kind),
    label,
    brief,
    count: all.filter((home) => kindsOf(home, look, today).includes(kind)).length,
  });
  const month = (day: string) => longMonth(at(day));
  if (look === 'leases')
    return [
      count(
        'ends',
        `End by ${month(endsSoonBy(today))}`,
        `By ${shortMonth(at(endsSoonBy(today)))}`,
      ),
      count(
        'soon',
        `End by ${month(endsLaterBy(today))}`,
        `By ${shortMonth(at(endsLaterBy(today)))}`,
      ),
      count('monthly', 'Monthly'),
      count('vacant', 'Vacant'),
    ];
  if (look === 'repairs') {
    const open = allPlaces(homes).flatMap(({ repairs }) => repairs);
    const urgent = open.filter((repair) => repair.urgent).length;
    return [
      { ...count('urgent', 'Urgent'), count: urgent },
      { ...count('open', 'Open'), count: open.length - urgent },
    ];
  }
  const due = count('due', 'Due');
  return [
    count('paid', 'Paid'),
    count('way', 'On its way'),
    ...(due.count ? [due] : []),
    count('late', 'Late'),
    count('vacant', 'Vacant'),
  ];
}

/** The row under all homes of a building, for what is broken in none of them. */
export const rowUnder = ({ homes }: Pick<Building, 'homes'>): number =>
  1 + Math.max(...homes.map(({ row }) => row));

/** What stands beside a building's name. */
export function sumOf(
  building: Pick<Building, 'homes' | 'repairs'>,
  look: Look,
  today: string,
): string {
  const { homes } = building;
  if (look === 'rent') {
    const [got, due] = [
      homes.reduce((sum, { gotCents }) => sum + gotCents, 0),
      homes.reduce((sum, { dueCents }) => sum + dueCents, 0),
    ];
    return due ? `${dollars(got)} of ${dollars(due)}` : '';
  }
  if (look === 'leases') {
    const ending = homes.filter((home) =>
      kindsOf(home, look, today).some((kind) => kind === 'ends' || kind === 'soon'),
    ).length;
    return ending ? `${ending} ending by ${longMonth(at(endsLaterBy(today)))}` : '';
  }
  const open = [building, ...homes].reduce((sum, { repairs }) => sum + repairs.length, 0);
  return open ? `${open} open` : '';
}

/** Where a home stands, or a building on its own, in the words of its panel. */
export function statusOf(home: Home | Site, look: Look, { month, today }: Homes): string {
  if (look === 'repairs' && home.repairs.length) return `${home.repairs.length} open`;
  if (!isHome(home)) return 'No repairs';
  if (home.state === 'vacant')
    return home.starts ? `Let from ${shortDay(home.starts.from, today)}` : 'Vacant';
  if (look === 'leases') {
    const last = lastDayOf(home);
    if (!last) return 'Month to month';
    return `${last < today ? 'Ended' : 'Ends'} ${shortDay(last, today)}`;
  }
  if (look === 'repairs') return 'No repairs';
  if (home.state === 'late') return `${usd(home.openCents)} late`;
  if (home.state === 'way') return `${usd(home.openCents)} on its way`;
  if (home.state === 'due') return `${usd(home.openCents)} due`;
  return home.state === 'paid' ? `${monthName(month)} paid` : 'Nothing due';
}

export const MONTH_MARKS: Record<MonthMark, { mark: Mark; label: string }> = {
  paid: { mark: 'paid', label: 'Paid' },
  slow: { mark: 'soon', label: 'Paid late' },
  way: { mark: 'way', label: 'On its way' },
  late: { mark: 'late', label: 'Late' },
  due: { mark: 'plain', label: 'Due' },
  none: { mark: 'plain', label: 'No rent' },
};

/** What somebody's autopay does next, or that it needs a look. */
export function autopayStatus({ next, trouble }: Autopay, today: string): string {
  if (trouble) return trouble === 'failed' ? 'Didn’t go through' : 'Paused';
  return next ? `${usd(next.cents)} on ${shortDay(next.on, today)}` : 'On';
}

/** How a repair stands: when somebody comes, who has it, or that it is new. */
export function repairStatus(repair: Home['repairs'][number]): string {
  if (repair.bookedFor) return bookedDay(repair.bookedFor);
  if (repair.status === 'IN_PROGRESS') return 'In progress';
  if (repair.status === 'ASSIGNED') return repair.vendor ?? 'Assigned';
  return repair.urgent ? 'Urgent' : 'New';
}

/** "Maple Court 2A", or "Maple Court · Whole building". */
export const nameOf = (one: Home | Site): string =>
  isHome(one) ? one.name : whereLabel(one, null);

/** Whether every word somebody typed is in a home's name or in the name of one of its people. */
export function finds(one: Pick<Home, 'name' | 'people'> | Site, typed: string): boolean {
  const also = 'whole' in one ? [WHOLE] : one.people.map(({ name }) => name);
  const text = [one.name, ...also].join(' ').toLowerCase();
  return typed
    .toLowerCase()
    .split(/\s+/)
    .every((word) => text.includes(word));
}
