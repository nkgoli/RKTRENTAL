import { leavesOn, type StayLease } from '@/lib/leases/tenancy';
import type { At } from './core';

const DAY_MS = 86_400_000;

/** The day their lease has for it: its first, or the one they left or plan to. Null while nobody knows. */
export const leaseDay = (stay: readonly StayLease[], at: At, now: Date): Date | null =>
  at === 'MOVE_IN' ? (stay[0]?.startDate ?? null) : leavesOn(stay, now);

/** Around the day of the move a report is there without being asked for. */
export function isTime(day: Date | null, at: At, now: Date): boolean {
  if (!day) return false;
  const [before, after] = at === 'MOVE_IN' ? [14, 30] : [14, 60];
  const past = now.getTime() - day.getTime();
  return past >= -before * DAY_MS && past < (after + 1) * DAY_MS;
}
