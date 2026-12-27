import { endOptionDates } from '@/lib/lease-create/validation';
import {
  addMonths,
  monthKey,
  rentDueDate,
  rentForDays,
  rentMonth,
  startOfUtcDay,
  type Cents,
} from '@/lib/ledger/core';
import { parsePerson, type FieldErrors } from '@/lib/tenants/validation';
import { parseLeaseDate, parseMoney } from './core';
import { pastEndDate, type LeaseTermName } from './current';

export type NewTenant = { name: string; email: string | null; phone: string | null };

type People = {
  /** Those who are the landlord's tenants already, by their ids. They come first. */
  known: string[];
  tenants: NewTenant[];
};

/** A lease that was signed on paper or in another app. */
export type SignedLease = People & {
  startDate: Date;
  endDate: Date;
  term: LeaseTermName;
  monthlyRent: string;
  rentDueDay: number;
  /** The first rent to charge, where the lease runs already. */
  chargedFrom: Date | null;
  deposit: string;
  /** The landlord has it already. */
  depositPaid: boolean;
  lateFee: string;
  graceDays: number;
};

/** One that is over: kept for its files, and for who lived there when. */
export type PastLease = People & {
  startDate: Date;
  endDate: Date;
  /** The day they moved out. Empty: with the end date, or not at all where they have the next lease. */
  leftOn: Date | null;
  monthlyRent: string;
};

/** By the name of the field. Those of a tenant end in their place: "email1". */
export type SignedLeaseProblems = Partial<Record<string, string>>;

/** As far back as rent can still be added to a lease. */
const MONTHS_BACK = 12;
const DAY_MS = 86_400_000;
const [EARLIEST, YEARS_AHEAD] = [new Date(Date.UTC(1950, 0, 1)), 5];

/**
 * The days that rent can be charged from, for a lease that runs already: up to the next one, or the
 * first one after a day that rent is settled until. Where it began partway through a month, its first
 * days are among them.
 */
export function rentDays(
  startDate: Date,
  rentDueDay: number,
  today: Date,
  until: Date = today,
): Date[] {
  if (startDate > today) return [];
  const [month, start] = [monthKey(today), monthKey(startDate)];
  const first = [addMonths(month, -MONTHS_BACK), start].sort()[1];
  const days = start === first && startDate.getUTCDate() !== rentDueDay ? [startDate] : [];
  const last = addMonths(monthKey(until), 1);
  for (let key = first; key <= last; key = addMonths(key, 1)) {
    const due = rentDueDate(key, rentDueDay);
    if (due >= startDate) days.push(due);
  }
  return days.slice(0, days.findIndex((day) => day > until) + 1);
}

/** What comes next: everything before it was settled without the app. */
export const nextRentDay = (days: readonly Date[], today: Date) =>
  days.find((day) => day >= today) ?? null;

/** What would be due by today with rent charged from each of those days on. */
export function dueSince(
  days: readonly Date[],
  {
    rentCents,
    rentDueDay,
    lastDay,
  }: { rentCents: Cents; rentDueDay: number; lastDay: Date | null },
  today: Date,
): Cents[] {
  let due = 0;
  return [...days]
    .reverse()
    .map((day) => {
      const { until } = rentMonth(day, rentDueDay);
      const to = lastDay && lastDay >= day && lastDay < until ? lastDay : until;
      if (day <= today) due += rentForDays(rentCents, day, to, rentDueDay);
      return due;
    })
    .reverse();
}

const isSame = (a: Date) => (b: Date) => a.getTime() === b.getTime();

type Parsed<T> = { ok: true; data: T } | { ok: false; problems: SignedLeaseProblems };

const reader = (form: FormData) => ({
  text: (name: string) => String(form.get(name) ?? '').trim(),
  isOn: (name: string) => form.get(name) === 'on',
});

/** Who is on the lease: tenants of the landlord by their ids, and the ones typed in. */
function readPeople(form: FormData, problems: SignedLeaseProblems): People {
  const known = [...new Set(form.getAll('tenant').map(String))].filter(Boolean);
  const rows = form.getAll('name').map((_, index) => ({
    index,
    get: (name: string) => form.getAll(name)[index] ?? null,
  }));
  const tenants: NewTenant[] = [];
  for (const { index, get } of rows) {
    const blank = ['name', 'email', 'phone'].every((name) => !String(get(name) ?? '').trim());
    if (blank && (index > 0 || known.length)) continue;
    const errors: FieldErrors = {};
    const person = parsePerson({ get }, errors, 'Enter a name.');
    const twice = person.email && tenants.find(({ email }) => email === person.email);
    if (twice) errors.email = `${twice.name} has this email.`;
    for (const [name, problem] of Object.entries(errors)) problems[`${name}${index}`] = problem;
    tenants.push(person);
  }
  if (!rows.length && !known.length) problems.name0 = 'Enter a name.';
  return { known, tenants };
}

function readRent(text: string, problems: SignedLeaseProblems): string | null {
  const rent = parseMoney(text);
  if (rent && Number(rent) > 0) return rent;
  problems.monthlyRent = 'Enter the rent.';
  return null;
}

function readStart(text: string, problems: SignedLeaseProblems, now: Date): Date | null {
  const startDate = parseLeaseDate(text);
  const latest = new Date(Date.UTC(now.getUTCFullYear() + YEARS_AHEAD, 11, 31));
  if (startDate && startDate >= EARLIEST && startDate <= latest) return startDate;
  problems.startDate = 'Enter the first day.';
  return null;
}

/** Somewhere it is tomorrow already. */
const isAhead = (day: Date, now: Date) => day.getTime() > now.getTime() + DAY_MS;

/** A day that can be left out, and can't be still to come. */
export function readPastDay(text: string, now: Date): { day: Date | null; problem?: string } {
  if (!text) return { day: null };
  const day = parseLeaseDate(text);
  if (!day || day < EARLIEST) return { day: null, problem: 'Enter a day.' };
  return isAhead(day, now) ? { day: null, problem: 'This date is in the future.' } : { day };
}

export function parseSignedLease(form: FormData, now: Date): Parsed<SignedLease> {
  const problems: SignedLeaseProblems = {};
  const { text, isOn } = reader(form);
  const today = startOfUtcDay(now);
  const people = readPeople(form, problems);
  const monthlyRent = readRent(text('monthlyRent'), problems);
  const dueDay = Number(text('rentDueDay') || 1);
  const rentDueDay = Number.isInteger(dueDay) && dueDay >= 1 && dueDay <= 28 ? dueDay : null;
  if (!rentDueDay) problems.rentDueDay = 'Choose a day.';
  const amount = (name: 'deposit' | 'lateFee') => {
    const value = parseMoney(text(name) || '0');
    if (!value) problems[name] = 'Enter an amount.';
    return value ?? '0.00';
  };
  const [deposit, lateFee] = [amount('deposit'), amount('lateFee')];
  const graceDays = Number(text('graceDays') || 0);
  if (!Number.isInteger(graceDays) || graceDays < 0 || graceDays > 31)
    problems.graceDays = 'Enter 0 to 31 days.';

  const startDate = readStart(text('startDate'), problems, now);
  const monthly = isOn('monthly');
  const endDate = parseLeaseDate(
    monthly
      ? endOptionDates(text('startDate'), rentDueDay ?? undefined).monthToMonth
      : text('endDate'),
  );
  if (!monthly && !endDate) problems.endDate = 'Enter the last day.';
  else if (startDate && endDate && endDate < startDate)
    problems.endDate = 'This is before it starts.';
  if (Object.keys(problems).length || !startDate || !endDate || !monthlyRent || !rentDueDay)
    return { ok: false, problems };

  let chargedFrom: Date | null = null;
  if (startDate <= today) {
    // It can be a day later already where the form was filled in, and rent can be paid ahead.
    const days = [today, new Date(today.getTime() + DAY_MS)].flatMap((day) =>
      rentDays(startDate, rentDueDay, day, new Date(day.getTime() + 366 * DAY_MS)),
    );
    const chosen = text('chargedFrom');
    const from = chosen ? parseLeaseDate(chosen) : nextRentDay(days, today);
    chargedFrom = (from && days.find(isSame(from))) || null;
    if (!chargedFrom) return { ok: false, problems: { chargedFrom: 'Choose a day.' } };
  }
  // They live there, so a lease whose last day has gone by goes on.
  const goesOn = isOn('goesOn') || pastEndDate({ endDate }, now);
  return {
    ok: true,
    data: {
      ...people,
      startDate,
      endDate,
      term: monthly ? 'MONTHLY' : goesOn ? 'FIXED_THEN_MONTHLY' : 'FIXED',
      monthlyRent,
      rentDueDay,
      chargedFrom,
      deposit,
      depositPaid: isOn('depositPaid'),
      lateFee,
      graceDays,
    },
  };
}

export function parsePastLease(form: FormData, now: Date): Parsed<PastLease> {
  const problems: SignedLeaseProblems = {};
  const { text } = reader(form);
  const people = readPeople(form, problems);
  const monthlyRent = readRent(text('monthlyRent'), problems);
  const startDate = readStart(text('startDate'), problems, now);
  const endDate = parseLeaseDate(text('endDate'));
  if (!endDate) problems.endDate = 'Enter the last day.';
  else if (startDate && endDate < startDate) problems.endDate = 'This is before it starts.';
  const { day: leftOn, problem } = readPastDay(text('leftOn'), now);
  if (problem) problems.leftOn = problem;
  else if (startDate && leftOn && leftOn < startDate) problems.leftOn = 'This is before it starts.';
  else if (!leftOn && endDate && isAhead(endDate, now))
    problems.leftOn = 'Enter the day they left.';
  if (Object.keys(problems).length || !startDate || !endDate || !monthlyRent)
    return { ok: false, problems };
  return { ok: true, data: { ...people, startDate, endDate, leftOn, monthlyRent } };
}
