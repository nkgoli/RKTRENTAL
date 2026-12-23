import { addMonths, monthKey, rentDueDate, startOfUtcDay } from '@/lib/ledger/core';
import { nextLeaseStart } from './core';
import { goesOn, type LeaseTermName } from './current';

type Runs = { endDate: Date; term: LeaseTermName; rentDueDay?: number };

/**
 * The first day for the lease after this one: once it ends. Where it has gone on since, that is with
 * its next rent, so that every month is on one of the two.
 */
export function startAfter(lease: Runs, now: Date): Date {
  const after = nextLeaseStart(lease.endDate);
  const today = startOfUtcDay(now);
  if (!goesOn(lease) || after >= today) return after;
  const month = monthKey(today);
  const due = rentDueDate(month, lease.rentDueDay);
  return due >= today ? due : rentDueDate(addMonths(month, 1), lease.rentDueDay);
}

/** The same for somebody else's lease, which can only start once they are out. */
export const freeAfter = (lease: Runs & { moveOutDate: Date | null }, now: Date): Date =>
  goesOn(lease) && lease.moveOutDate && lease.moveOutDate > lease.endDate
    ? nextLeaseStart(lease.moveOutDate)
    : startAfter(lease, now);
