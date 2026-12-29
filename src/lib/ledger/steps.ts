import { ordinal } from '@/lib/lease-create/format';
import { runsThrough } from '@/lib/leases/current';
import {
  addMonths,
  baseRentOn,
  centsToDecimal,
  isLeaseRent,
  dayBefore,
  dueDateIn,
  dueDayOn,
  formatUsd,
  monthKey,
  rentChanges,
  rentDueDate,
  rentFrom,
  rentMonthOn,
  type Cents,
  type LeaseTerms,
  type LedgerCharge,
  type RentChange,
  type RentSchedule,
  type RentStep,
  type StoredStep,
} from './core';

/**
 * Another rent, or another due day, for a lease that runs already: from its first day, as if it had
 * been that all along, or from a month of rent on. That is the rent alone: what is charged with it is in
 * `extras.ts`. Pure rules like those in `core.ts`.
 */

type Rent = Pick<LeaseTerms, 'startDate' | 'monthlyRentCents' | 'rentDueDay' | 'steps'>;

/** What changes, and since when. What isn't named stays as it is. */
export type RentUpdate = {
  /** The first day of a month of rent, or null for all along. */
  from: Date | null;
  rentCents?: Cents;
  dueDay?: number;
};

/** What a lease asks for, in order. The first of them counts from its first day. */
const stepsOf = ({ startDate, monthlyRentCents, rentDueDay = 1, steps }: Rent): RentStep[] => {
  const [first, ...later] = steps?.length
    ? steps
    : [{ from: startDate, rentCents: monthlyRentCents, dueDay: rentDueDay }];
  return [{ ...first, from: startDate }, ...later];
};

/**
 * The same with each of them beginning with a month of rent, by what is asked for before it. One that
 * changes nothing is left out.
 */
function inOrder([first, ...later]: readonly RentStep[]): RentStep[] {
  const out = [first];
  for (const step of later) {
    const before = out.at(-1)!;
    if (step.rentCents === before.rentCents && step.dueDay === before.dueDay) continue;
    const month = monthKey(step.from);
    const due = rentDueDate(month, before.dueDay);
    const from = due > before.from ? due : rentDueDate(addMonths(month, 1), before.dueDay);
    out.push({ ...step, from });
  }
  return out;
}

/**
 * The steps of a lease with another rent or due day from a day on. That counts until the next change
 * which is still to come: those stay the way they were planned. What came before today is replaced.
 */
export function withRent(
  lease: Rent,
  { from, rentCents, dueDay }: RentUpdate,
  today: Date,
): RentStep[] {
  const steps = stepsOf(lease);
  const day = from && from > lease.startDate ? from : lease.startDate;
  const out = steps.filter((step) => step.from < day);
  out.push({
    from: day,
    rentCents: rentCents ?? baseRentOn(lease, day),
    dueDay: dueDay ?? dueDayOn(lease, day),
  });
  steps.forEach((step, index) => {
    if (step.from <= day) return;
    const [was, now] = [steps[index - 1], out.at(-1)!];
    const isPlanned = step.from > today;
    const ownRent = rentCents === undefined || (isPlanned && step.rentCents !== was.rentCents);
    const ownDay = dueDay === undefined || (isPlanned && step.dueDay !== was.dueDay);
    out.push({
      from: step.from,
      rentCents: ownRent ? step.rentCents : now.rentCents,
      dueDay: ownDay ? step.dueDay : now.dueDay,
    });
  });
  return inOrder(out);
}

/** The same without the change on a day: what counted before it goes on. */
export const withoutChange = (lease: Rent, day: Date, today: Date): RentStep[] => {
  const before = dayBefore(day);
  const update = { rentCents: baseRentOn(lease, before), dueDay: dueDayOn(lease, before) };
  return withRent(lease, { from: day, ...update }, today);
};

/** The steps of a lease that begins on another day now. What was over by then is left out. */
export function startingOn(steps: readonly RentStep[], startDate: Date): RentStep[] {
  const first = Math.max(
    0,
    steps.findLastIndex(({ from }) => from <= startDate),
  );
  return inOrder([{ ...steps[first], from: startDate }, ...steps.slice(first + 1)]);
}

/** The way a lease keeps them: beside what counts on that day, or alone where nothing changes. */
export function storedRent(
  steps: readonly RentStep[],
  day: Date,
): { monthlyRent: string; rentDueDay: number; rentSteps: StoredStep[] | null } {
  const [first] = steps;
  const lease = { monthlyRentCents: first.rentCents, rentDueDay: first.dueDay, steps };
  return {
    monthlyRent: centsToDecimal(baseRentOn(lease, day)),
    rentDueDay: dueDayOn(lease, day),
    rentSteps:
      steps.length > 1
        ? steps.map(({ from, rentCents, dueDay }) => ({
            from: from.toISOString().slice(0, 10),
            rent: centsToDecimal(rentCents),
            dueDay,
          }))
        : null,
  };
}

/** A day on which rent begins to be charged, for a lease whose rent may be due on another day now. */
export function movedAlong(
  lease: Pick<LeaseTerms, 'startDate' | 'rentDueDay' | 'steps'>,
  day: Date,
): Date {
  const isSame = (other: Date) => other.getTime() === day.getTime();
  if (isSame(lease.startDate) || isSame(rentMonthOn(lease, day).from)) return day;
  return dueDateIn(lease, monthKey(day)) ?? day;
}

/** How far ahead a change can be planned. */
const MONTHS_AHEAD = 12;

/**
 * The days a change can count from: the first of each month of rent since the app charges it, and of
 * those in the next year. All along is not among them.
 */
export function changeDays(
  lease: RentSchedule,
  charged: Date | null,
  now: Date,
  ahead = MONTHS_AHEAD,
): Date[] {
  const { startDate, steps } = lease;
  const [first, today, start] = [charged ?? now, now, startDate].map(monthKey);
  const last = addMonths([today, start].sort()[1], ahead);
  const days = new Map<number, Date>();
  const add = (day: Date) => days.set(day.getTime(), day);
  for (let month = [first, start].sort()[1]; month <= last; month = addMonths(month, 1)) {
    const due = dueDateIn(lease, month);
    if (due) add(due);
    for (const { from } of steps ?? []) if (monthKey(from) === month) add(from);
  }
  return [...days.values()]
    .filter((day) => day > startDate && rentFrom(lease, day))
    .sort((a, b) => a.getTime() - b.getTime());
}

/**
 * Those days, and the one that is meant most of the time: the next that nobody was charged for. Null
 * for a lease that hasn't begun: there, it is all along.
 */
export function daysToChoose(
  lease: RentSchedule,
  charges: LedgerCharge[],
  now: Date,
  ahead?: number,
): { days: Date[]; usual: Date | null } {
  const charged = charges
    .filter(isLeaseRent)
    .map(({ dueDate }) => dueDate)
    .sort((a, b) => a.getTime() - b.getTime());
  const days = changeDays(lease, charged[0] ?? null, now, ahead);
  if (lease.startDate > now) return { days, usual: null };
  const last = charged.at(-1);
  const usual = days.find((day) => day > now && !(last && day <= last));
  return { days, usual: usual ?? days.at(-1) ?? null };
}

/** What is planned to change about the rent of a lease, as long as it runs by then. */
export const comingRent = (lease: RentSchedule, now: Date): RentChange[] =>
  rentChanges(lease, now).filter(({ from }) => rentFrom(lease, from));

/** "$1,700", "due on the 15th", or both. */
export const changeText = ({ rentCents, dueDay }: Pick<RentChange, 'rentCents' | 'dueDay'>) =>
  [
    ...(rentCents === null ? [] : [formatUsd(rentCents)]),
    ...(dueDay === null ? [] : [`due on the ${ordinal(dueDay)}`]),
  ].join(', ');

/** What a lease asks for by now. Once it is over, it is what it asked for in the end. */
export function rentToday(lease: RentSchedule, now: Date): { rentCents: Cents; dueDay: number } {
  const last = runsThrough(lease, lease.nextStart);
  const day = last && last < now ? last : now;
  return { rentCents: baseRentOn(lease, day), dueDay: dueDayOn(lease, day) };
}
