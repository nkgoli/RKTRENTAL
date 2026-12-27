import {
  centsToDecimal,
  dayOf,
  dueDayOn,
  missingRent,
  monthKey,
  partKey,
  priceOf,
  rentFrom,
  rentMonthOn,
  rentOn,
  rentStartsOn,
  toCents,
  withComing,
  type Cents,
  type NewCharge,
  type RentSchedule,
} from './core';
import { lastDayToPay } from './late-fees';
import { chargesAgain, missingFirstRent } from './lease-setup';
import { chargeOf, feeKeyOf, newRow, type RentRow } from './taken';

/**
 * Rent that a lease has been charged already, once it asks for another rent, on another day, or says
 * something else about its first and its last month. The charges follow what it says, paid or not: what
 * is still owed comes from all the payments anyway. Pure rules like those in `core.ts`.
 */

export type Repricing = {
  /** What the lease said when that rent was charged. */
  was: RentSchedule;
  /** Since when another rent or due day counts: null for all along, undefined where neither changed. */
  from?: Date | null;
};

type Lease = RentSchedule & { state: string | null };
/** Rent that a manager has changed by hand, and that nothing takes the place of. */
type Stuck = Pick<RentRow, 'dueDate'>;

const isRent = ({ kind }: Pick<RentRow, 'kind'>) => kind === 'RENT';
const startsLater = ({ chargedFrom, startDate }: Lease) =>
  Boolean(chargedFrom && chargedFrom > startDate);

/** What a charge comes to by now. What a manager made of one stays, beside what it would be. */
function priced(row: RentRow, cents: Cents): RentRow {
  const price = centsToDecimal(cents);
  return row.originalAmount === null
    ? { ...row, amount: price }
    : { ...row, originalAmount: price === row.amount ? null : price };
}

/** Whether each of them is still for the same days. */
const isInPlace = (lease: Lease, was: RentSchedule, rows: readonly RentRow[]) =>
  rows.every(({ dueDate }) => {
    const day = new Date(dueDate);
    const [now, then] = [rentMonthOn(lease, day), rentMonthOn(was, day)];
    return (
      dueDayOn(lease, day) === dueDayOn(was, day) &&
      now.from.getTime() === then.from.getTime() &&
      now.until.getTime() === then.until.getTime()
    );
  });

/** The same days at another price. Of a month that is charged in parts, they never cost more than it. */
function pricedAgain(lease: Lease, rows: readonly RentRow[]): RentRow[] {
  const out: RentRow[] = [];
  for (const row of rows.toSorted((a, b) => a.dueDate.localeCompare(b.dueDate))) {
    const day = new Date(row.dueDate);
    const month = rentMonthOn(lease, day);
    const until = row.coversThrough === null ? month.until : new Date(row.coversThrough);
    const before = out
      .filter(({ dueDate }) => dueDate >= dayOf(month.from))
      .reduce((sum, { amount }) => sum + toCents(amount), 0);
    const left = Math.max(0, rentOn(lease, day) - before);
    out.push(priced(row, Math.min(priceOf(lease, day, until), left)));
  }
  return out;
}

/** The days that are only on their own because the due day moves then. */
const turnsOf = ({ id, steps }: RentSchedule) =>
  (steps ?? []).slice(1).map(({ from }) => partKey(id, from));

/**
 * The same months by another due day, from the first of them up to this one. A charge that is still
 * there keeps its place on the ledger. `stuck` is one that isn't, though a manager had changed it.
 */
function plannedAgain(
  lease: Lease,
  { was, from }: Repricing,
  rows: readonly RentRow[],
  { fromStart, now }: { fromStart: boolean; now: Date },
): { rows: RentRow[]; stuck: Stuck | null } {
  const months = rows.map(({ dueDate }) => dueDate.slice(0, 7)).sort();
  const whole = rows.filter(({ description }) => description.startsWith('rent:'));
  const first = from ? monthKey(from) : fromStart ? monthKey(lease.startDate) : months[0];
  const last = [monthKey(now), ...whole.map(({ dueDate }) => dueDate.slice(0, 7))].sort().at(-1)!;
  const opening = !from && fromStart ? missingFirstRent(lease, []) : null;
  // What the lease says. What a manager made of a charge is on its row, or for one that has none.
  const says = missingRent({ ...lease, coming: null }, [], first, last);
  const plan = [...(opening ? [opening] : []), ...says].filter(
    ({ dueDate }) => !from || dueDate >= from,
  );
  const known = new Map(rows.map((row) => [row.description, row]));
  const keys = new Set(plan.map(({ description }) => description));
  const turns = turnsOf(was);
  return {
    rows: plan.map((charge) => {
      const row = known.get(charge.description);
      if (!row) return newRow(withComing(lease, charge), now);
      return {
        ...priced(row, charge.amountCents),
        dueDate: dayOf(charge.dueDate),
        coversThrough: charge.coversThrough ? dayOf(charge.coversThrough) : null,
      };
    }),
    stuck:
      rows.find(
        ({ description, originalAmount }) =>
          originalAmount !== null && !keys.has(description) && !turns.includes(description),
      ) ?? null,
  };
}

/** Rent to come that a manager has changed ahead, and that the lease isn't going to charge any more. */
function lost(lease: Lease, was: RentSchedule): NewCharge | null {
  const { coming } = lease;
  if (!coming?.size) return null;
  const months = [...coming.keys()].map((key) => key.split(':')[2].slice(0, 7)).sort();
  const plan = (terms: RentSchedule) => missingRent(terms, [], months[0], months.at(-1)!);
  const keys = new Set([...plan(lease).map(({ description }) => description), ...turnsOf(was)]);
  return (
    plan(was).find(({ description }) => coming.has(description) && !keys.has(description)) ?? null
  );
}

/** The last month in full, where it was charged by the day only because the lease said so. */
const withLastMonth = (lease: Lease, was: RentSchedule, rows: readonly RentRow[]): RentRow[] =>
  rows.map((row) => {
    if (!isRent(row) || row.coversThrough === null) return row;
    const [then, now] = [was, lease].map((terms) => rentFrom(terms, new Date(row.dueDate)));
    const isLast = then?.coversThrough && dayOf(then.coversThrough) === row.coversThrough;
    return isLast && now && !now.coversThrough
      ? { ...priced(row, now.amountCents), coversThrough: null }
      : row;
  });

/** The days before rent is first due: free from now on, or charged after all where the month is. */
function withFirstDays(lease: Lease, rows: readonly RentRow[], now: Date): RentRow[] {
  const start = dayOf(lease.startDate);
  const due = dayOf(rentStartsOn({ ...lease, prorateFirstMonth: false, chargedFrom: null }));
  if (lease.prorateFirstMonth === false)
    return rows.filter((row) => !isRent(row) || row.dueDate < start || row.dueDate >= due);
  const isCharged = rows.some((row) => isRent(row) && row.dueDate === due);
  if (startsLater(lease) || !(isCharged || chargesAgain(lease.startDate, now))) return [...rows];
  const first = missingFirstRent(
    lease,
    rows.filter(isRent).map((row) => chargeOf(lease.id, row)),
  );
  return first ? [...rows, newRow(first, now)] : [...rows];
}

/**
 * The rent of a lease by what it says now. `stuck` is a charge that a manager has changed by hand, for
 * days that would be charged another way: nobody knows what to make of that one.
 */
export function repriced(
  lease: Lease,
  rows: readonly RentRow[],
  change: Repricing,
  now: Date,
): { rows: RentRow[]; stuck: Stuck | null } {
  const { was, from } = change;
  const since = dayOf(from && from > lease.startDate ? from : lease.startDate);
  const own = from === undefined ? [] : rows.filter((row) => isRent(row) && row.dueDate >= since);
  const firstDay = dayOf(rentStartsOn({ ...was, chargedFrom: null }));
  const fromStart =
    !startsLater(lease) && rows.some((row) => isRent(row) && row.dueDate <= firstDay);
  const again =
    !own.length || isInPlace(lease, was, own)
      ? { rows: pricedAgain(lease, own), stuck: null }
      : plannedAgain(lease, change, own, { fromStart, now });
  let next = [...rows.filter((row) => !own.includes(row)), ...again.rows];
  const says = (terms: RentSchedule, name: 'prorateFirstMonth' | 'prorateLastMonth') =>
    terms[name] ?? true;
  if (says(was, 'prorateLastMonth') && !says(lease, 'prorateLastMonth'))
    next = withLastMonth(lease, was, next);
  if (says(was, 'prorateFirstMonth') !== says(lease, 'prorateFirstMonth'))
    next = withFirstDays(lease, next, now);

  // Nobody is late with what they couldn't know of by the last day to pay. Rent that has earned its fee
  // was late all the same.
  const before = new Map(rows.map((row) => [row.id, row]));
  const fees = new Set(rows.filter((row) => !isRent(row)).map(({ description }) => description));
  const asked = (row: RentRow): RentRow => {
    const old = before.get(row.id);
    if (!old || !isRent(row)) return row;
    const isMore = toCents(row.amount) > toCents(old.amount) || row.dueDate < old.dueDate;
    const isOver = dayOf(now) > dayOf(lastDayToPay(lease, chargeOf(lease.id, row)));
    const fee = feeKeyOf(lease.id, row);
    return isMore && isOver && !(fee && fees.has(fee))
      ? { ...row, createdAt: now.toISOString() }
      : row;
  };
  const ahead = lost(lease, was);
  const stuck = again.stuck ?? (ahead && { dueDate: dayOf(ahead.dueDate) });
  return { rows: next.map(asked), stuck };
}
