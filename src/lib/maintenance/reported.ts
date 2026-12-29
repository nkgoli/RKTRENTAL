import { runsAll, type Member } from '@/lib/auth/areas';
import { isTakenOver } from '@/lib/leases/current';
import { todayIn } from '@/lib/reader-day';
import { parseIsoDate } from '@/lib/tenants/validation';

/** Requests that reach the manager by phone or in person: who told them, and on which day. */

export type Resident = { id: string; name: string };
export type Reported = {
  /** The tenant it came from; nobody when the manager found it. */
  tenantId?: string | null;
  /** "2026-12-03"; today when it is left out. */
  reportedOn?: string;
};

const DAY_MS = 86_400_000;

/**
 * The moment to keep for a day: noon in UTC is that same day everywhere in the country, and today,
 * where somebody types it, is now. Null for what is no day, and "ahead" for one that hasn't come yet.
 */
export function momentOn(day: string, now: Date, zone?: string): Date | 'ahead' | null {
  const date = parseIsoDate(day);
  if (!date || date.getUTCFullYear() < 2000) return null;
  const today = Date.parse(todayIn(zone, now));
  // The next day has already begun further east.
  if (date.getTime() > today + DAY_MS) return 'ahead';
  return date.getTime() < today ? new Date(date.getTime() + DAY_MS / 2) : now;
}

/** The moment something was reported. A sentence says what is wrong with the day. */
export function reportedAt(day: string, now: Date, zone?: string): Date | string {
  const at = momentOn(day, now, zone);
  return at === 'ahead'
    ? 'The date it was reported is in the future.'
    : (at ?? 'Enter the date it was reported.');
}

/** Everybody on a unit's leases once, also when a renewal has been signed. Not whoever it left out. */
export const residentsOf = (
  leases: { status: string; startDate: Date; tenants: { tenant: Resident }[] }[],
  now = new Date(),
): Resident[] => [
  ...new Map(
    leases
      .filter(({ startDate }) => !isTakenOver({ startDate, unit: { leases } }, now))
      .flatMap(({ tenants }) => tenants.map(({ tenant }) => [tenant.id, tenant] as const)),
  ).values(),
];

/** Everybody on the landlord's side who enters one, or once did. */
const LANDLORDS = ['MANAGER', 'HELPER', 'OWNER'];

/**
 * What a tenant sent says itself who sent it and when; a manager can put right only what a manager
 * entered. Before that was possible, a request with a tenant was always the tenant's own.
 */
export const enteredByManager = (request: {
  tenantId: string | null;
  events: { kind: string; actor: { role: string } | null }[];
}): boolean =>
  !request.tenantId ||
  request.events.some(
    ({ kind, actor }) => kind === 'CREATED' && LANDLORDS.includes(actor?.role ?? ''),
  );

/**
 * Whether somebody can put a comment right: one of their own, and whoever runs the company any that the
 * office wrote. A tenant's stays as they wrote it.
 */
export const correctable = (
  who: Member & { subjectId: string },
  { kind, actor }: { kind: string; actor: { id: string; role: string } | null },
): boolean =>
  kind === 'COMMENT' &&
  !!actor &&
  LANDLORDS.includes(actor.role) &&
  (actor.id === who.subjectId || runsAll(who));
