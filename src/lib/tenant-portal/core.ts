/** The tenant portal's rules: who lives there, what comes at the end of a lease, and how repairs stand. */
import { bookedDay } from '@/lib/homes/look';
import type { Offer } from '@/lib/homes/types';
import { goesOn, type LeaseTermName } from '@/lib/leases/current';
import type { Cents, RentPart } from '@/lib/ledger/core';
import { formatDate } from '@/lib/properties/format';

const DAY_MS = 86_400_000;

/** Days before its end from which a tenant can ask for a new lease. */
export const RENEWAL_WINDOW_DAYS = 90;

export function parseOccupants(raw: string | null | undefined): string[] {
  return (raw ?? '')
    .split(/[,;\n]/)
    .map((name) => name.trim())
    .filter(Boolean);
}

export function daysBetween(from: Date, to: Date): number {
  const start = Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate());
  const end = Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), to.getUTCDate());
  return Math.round((end - start) / DAY_MS);
}

/** What is about to happen to a lease: they move out, or it ends without a new one yet. */
export type LeaseNotice =
  { kind: 'move-out'; noticeGivenAt: Date | null; moveOutDate: Date } | { kind: 'renewal' } | null;

export function leaseNotice(
  lease: {
    endDate: Date;
    term: LeaseTermName;
    noticeGivenAt: Date | null;
    moveOutDate: Date | null;
    /** The next lease for this home is already set up, so there is nothing to renew. */
    followed?: boolean;
  },
  now: Date,
): LeaseNotice {
  const { moveOutDate, noticeGivenAt } = lease;
  if (moveOutDate) return { kind: 'move-out', noticeGivenAt, moveOutDate };
  if (lease.term === 'MONTHLY' || lease.followed) return null;
  const left = daysBetween(now, lease.endDate);
  return left >= 0 && left <= RENEWAL_WINDOW_DAYS ? { kind: 'renewal' } : null;
}

/** The new lease a tenant was offered, beside the one they have. */
export type OfferedLease = Pick<Offer, 'id' | 'rentCents' | 'until' | 'answer' | 'answered'> & {
  nowCents: Cents;
  /** What is charged with the rent, or taken off it. */
  extras: RentPart[];
  /** Its first day. */
  from: string;
  /** What happens without it. */
  otherwise: string;
};

/** What happens to a lease that is not renewed. */
export const withoutRenewal = (lease: { endDate: Date; term: LeaseTermName }) =>
  goesOn(lease)
    ? 'Your lease goes on month to month.'
    : `Your lease ends ${formatDate(lease.endDate)}.`;

/** Images and PDFs open inline; Word files can only be downloaded. */
export function canPreview(mimeType: string): boolean {
  return mimeType === 'application/pdf' || mimeType.startsWith('image/');
}

type RepairStatus = 'NEW' | 'ASSIGNED' | 'IN_PROGRESS' | 'DONE' | 'CANCELLED';

export const isOpenRepair = (status: RepairStatus) => status !== 'DONE' && status !== 'CANCELLED';

export function repairStatusLabel(status: RepairStatus): string {
  return {
    NEW: 'Received',
    ASSIGNED: 'Scheduled',
    IN_PROGRESS: 'In progress',
    DONE: 'Done',
    CANCELLED: 'Cancelled',
  }[status];
}

/** How a repair stands: the day somebody comes, once there is one. */
export const repairState = (repair: { status: RepairStatus; bookedFor: Date | null }): string =>
  repair.bookedFor && isOpenRepair(repair.status)
    ? bookedDay(repair.bookedFor.toISOString().slice(0, 10))
    : repairStatusLabel(repair.status);
