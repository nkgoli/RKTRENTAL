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

/** A lease that was signed on paper or in another app. */
export type SignedLease = {
  tenants: NewTenant[];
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

/** By the name of the field. Those of a tenant end in their place: "email1". */
export type SignedLeaseProblems = Partial<Record<string, string>>;

/** As far back as rent can still be added to a lease. */
const MONTHS_BACK = 12;
const DAY_MS = 86_400_000;
const [EARLIEST, YEARS_AHEAD] = [new Date(Date.UTC(1950, 0, 1)), 5];

/**
 * The days that rent can be charged from, for a lease that runs already: up to the next one. Where it
 * began partway through a month, its first days are among them.
 */
export function rentDays(startDate: Date, rentDueDay: number, today: Date): Date[] {
  if (startDate > today) return [];
  const [month, start] = [monthKey(today), monthKey(startDate)];
  const first = [addMonths(month, -MONTHS_BACK), start].sort()[1];
  const days = start === first && startDate.getUTCDate() !== rentDueDay ? [startDate] : [];
  for (let key = first; key <= addMonths(month, 1); key = addMonths(key, 1)) {
    const due = rentDueDate(key, rentDueDay);
    if (due >= startDate) days.push(due);
  }
  return days.slice(0, days.findIndex((day) => day > today) + 1);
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

export function parseSignedLease(
  form: FormData,
  now: Date,
): { ok: true; data: SignedLease } | { ok: false; problems: SignedLeaseProblems } {
  const problems: SignedLeaseProblems = {};
  const text = (name: string) => String(form.get(name) ?? '').trim();
  const isOn = (name: string) => form.get(name) === 'on';
  const today = startOfUtcDay(now);

  const rows = form.getAll('name').map((_, index) => ({
    index,
    get: (name: string) => form.getAll(name)[index] ?? null,
  }));
  const tenants: NewTenant[] = [];
  for (const { index, get } of rows) {
    const blank = ['name', 'email', 'phone'].every((name) => !String(get(name) ?? '').trim());
    if (blank && index > 0) continue;
    const errors: FieldErrors = {};
    const person = parsePerson({ get }, errors, 'Enter a name.');
    const twice = person.email && tenants.find(({ email }) => email === person.email);
    if (twice) errors.email = `${twice.name} has this email.`;
    for (const [name, problem] of Object.entries(errors)) problems[`${name}${index}`] = problem;
    tenants.push(person);
  }
  if (!rows.length) problems.name0 = 'Enter a name.';

  const monthlyRent = parseMoney(text('monthlyRent'));
  if (!monthlyRent || Number(monthlyRent) <= 0) problems.monthlyRent = 'Enter the rent.';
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

  const startDate = parseLeaseDate(text('startDate'));
  const latest = new Date(Date.UTC(today.getUTCFullYear() + YEARS_AHEAD, 11, 31));
  if (!startDate || startDate < EARLIEST || startDate > latest)
    problems.startDate = 'Enter the first day.';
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
    // It can be a day later already where the form was filled in.
    const days = [today, new Date(today.getTime() + DAY_MS)].flatMap((day) =>
      rentDays(startDate, rentDueDay, day),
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
      tenants,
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
