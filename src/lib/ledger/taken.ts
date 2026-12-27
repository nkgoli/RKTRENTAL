import type { Charge } from '@prisma/client';
import { newId } from '@/lib/new-id';
import {
  centsToDecimal,
  dayBefore,
  dayOf,
  dueDateIn,
  lateFeeKey,
  rentMonthOn,
  rentStartsOn,
  toCents,
  type LedgerCharge,
  type NewCharge,
  type RentSchedule,
} from './core';
import { lastDayToPay } from './late-fees';

/**
 * Rent that came off a lease because it was to end sooner. The lease keeps it the way it was, and gets
 * it back as that once it runs longer after all. Pure rules like those in `core.ts`.
 */

/** A charge for rent, or the late fee for it, the way a lease keeps it. */
export type RentRow = {
  id: string;
  kind: 'RENT' | 'LATE_FEE';
  amount: string;
  originalAmount: string | null;
  dueDate: string;
  /** More time to pay it. What was kept before the app had that doesn't say. */
  payBy?: string | null;
  coversThrough: string | null;
  description: string;
  automatic: boolean;
  /** Since when it has been asked for. */
  createdAt: string;
};

export type TakenRent = {
  was: RentRow;
  /** What is left of it. Null where all of it went. */
  left: Pick<RentRow, 'amount' | 'coversThrough'> | null;
  /** When that was. */
  at: string;
};

const money = (value: { toString(): string }) => centsToDecimal(toCents(value));

/** The charge as a row, or null for anything that isn't rent of the lease or a late fee for it. */
export function rentRow(charge: Charge): RentRow | null {
  const { id, kind, description, dueDate, payBy, coversThrough, originalAmount } = charge;
  const { amount, automatic, createdAt, leaseId } = charge;
  const isFee = kind === 'LATE_FEE' && description?.startsWith(`late-fee:${leaseId}:`);
  if (!isFee && !(kind === 'RENT' && /^(rent|prorated):/.test(description ?? ''))) return null;
  return {
    id,
    kind: isFee ? 'LATE_FEE' : 'RENT',
    amount: money(amount),
    originalAmount: originalAmount && money(originalAmount),
    dueDate: dayOf(dueDate),
    payBy: payBy && dayOf(payBy),
    coversThrough: coversThrough && dayOf(coversThrough),
    description: description!,
    automatic,
    createdAt: createdAt.toISOString(),
  };
}

export const chargeOf = (leaseId: string, row: RentRow): LedgerCharge => ({
  id: row.id,
  leaseId,
  kind: row.kind,
  amountCents: toCents(row.amount),
  originalCents: row.originalAmount === null ? null : toCents(row.originalAmount),
  dueDate: new Date(row.dueDate),
  payBy: row.payBy ? new Date(row.payBy) : null,
  coversThrough: row.coversThrough === null ? null : new Date(row.coversThrough),
  description: row.description,
  depositReturnId: null,
});

/** The other way round, for rent that is asked for from now on. */
export const newRow = (rent: NewCharge, now: Date): RentRow => ({
  id: newId(),
  kind: rent.kind,
  amount: centsToDecimal(rent.amountCents),
  originalAmount: rent.originalCents === undefined ? null : centsToDecimal(rent.originalCents),
  dueDate: dayOf(rent.dueDate),
  payBy: rent.payBy ? dayOf(rent.payBy) : null,
  coversThrough: rent.coversThrough ? dayOf(rent.coversThrough) : null,
  description: rent.description,
  automatic: false,
  createdAt: now.toISOString(),
});

/** The late fee for some rent, by its key. A part of a month has none. */
export const feeKeyOf = (leaseId: string, { description }: Pick<LedgerCharge, 'description'>) =>
  description?.startsWith('rent:') ? lateFeeKey(leaseId, description.slice(-7)) : null;

const isSame = (one: Pick<RentRow, 'amount' | 'coversThrough'>, other: typeof one) =>
  one.amount === other.amount && one.coversThrough === other.coversThrough;

/**
 * The rent of a lease with everything on it again that had come off. What somebody has changed since
 * stays the way they left it, and days that are charged for by now are not charged twice.
 */
export function withTaken(
  lease: Pick<
    RentSchedule,
    'id' | 'startDate' | 'rentDueDay' | 'steps' | 'prorateFirstMonth' | 'chargedFrom' | 'graceDays'
  > & { state: string | null },
  taken: readonly TakenRent[],
  rows: readonly RentRow[],
  now: Date,
): RentRow[] {
  const back = new Map<string, RentRow>();
  const stored = new Map(rows.map((row) => [row.id, row]));
  const all = () => [...rows.filter(({ id }) => !back.has(id)), ...back.values()];
  const inOrder = taken.toSorted((a, b) => a.was.dueDate.localeCompare(b.was.dueDate));
  const isUntouched = ({ was, left }: TakenRent) => {
    const row = stored.get(was.id);
    return left ? Boolean(row && isSame(row, left)) : !row;
  };
  const until = ({ dueDate, coversThrough }: RentRow) =>
    coversThrough ?? dayOf(rentMonthOn(lease, new Date(dueDate)).until);
  /** Whether the lease still charges rent from this day: from a due day, its first, or after a part. */
  const begins = ({ dueDate, description }: RentRow, others: readonly RentRow[]) => {
    const isDay = (day: Date | null) => day !== null && dayOf(day) === dueDate;
    return description.startsWith('rent:')
      ? isDay(dueDateIn(lease, description.slice(-7)))
      : isDay(rentStartsOn(lease)) ||
          Boolean(lease.steps?.some(({ from }) => isDay(from))) ||
          others.some((other) => until(other) === dayOf(dayBefore(new Date(dueDate))));
  };
  /** Nobody is late with rent whose last day to pay went by while the app didn't ask for it. */
  const asked = ({ was, at }: TakenRent): RentRow => {
    const last = dayOf(lastDayToPay(lease, chargeOf(lease.id, was)));
    const turnedLate = at.slice(0, 10) <= last && dayOf(now) > last;
    return turnedLate ? { ...was, createdAt: now.toISOString() } : was;
  };

  for (const one of inOrder) {
    const { was, left } = one;
    if (was.kind !== 'RENT' || !isUntouched(one)) continue;
    const others = all().filter(({ kind, id }) => kind === 'RENT' && id !== was.id);
    const isCharged = others.some(
      (other) => other.dueDate <= until(was) && until(other) >= was.dueDate,
    );
    // More time to pay is for what is left of it as well.
    const { payBy } = stored.get(was.id) ?? was;
    if (!isCharged && (left || begins(was, others)))
      back.set(was.id, left ? { ...was, payBy } : asked(one));
  }
  const fees = new Set([...back.values()].map((row) => feeKeyOf(lease.id, row)));
  for (const one of inOrder) {
    const { was } = one;
    if (was.kind !== 'LATE_FEE' || !fees.has(was.description) || !isUntouched(one)) continue;
    if (!all().some(({ id, description }) => id !== was.id && description === was.description))
      back.set(was.id, was);
  }
  return all();
}

/**
 * What came off between two states of a lease's rent, besides what had come off `earlier` and still is.
 * A charge that was cut twice is remembered the way it was at first.
 */
export function takenOff(
  before: readonly RentRow[],
  after: readonly RentRow[],
  at: Date,
  earlier: readonly TakenRent[] = [],
): TakenRent[] {
  const now = new Map(after.map((row) => [row.id, row]));
  const first = new Map(earlier.map((one) => [one.was.id, one]));
  const off = before.flatMap((was): TakenRent[] => {
    const row = now.get(was.id);
    if (row && isSame(row, was)) return [];
    const left = row ? { amount: row.amount, coversThrough: row.coversThrough } : null;
    const known = first.get(was.id);
    const cutBefore = known?.left && isSame(known.left, was);
    return [{ was: cutBefore ? known.was : was, left, at: at.toISOString() }];
  });
  const ids = new Set(off.map(({ was }) => was.id));
  return [...earlier.filter(({ was }) => !ids.has(was.id)), ...off];
}
