import type { ESignStatus, LeaseStatus } from '@prisma/client';
import { formatDate, formatMoney, unitLabel } from '@/lib/properties/format';
import { spanOf, type ClosedLease } from './current';
import type { LeaseListItem } from './queries';

export { formatDate, formatMoney, unitLabel };

export function leaseName(lease: Pick<LeaseListItem, 'tenants'>) {
  return (
    lease.tenants.find((t) => t.isPrimary)?.tenant.name ??
    lease.tenants[0]?.tenant.name ??
    'No tenant'
  );
}

export function term(start: Date, end: Date, monthToMonth = false) {
  return monthToMonth
    ? `Month to month from ${formatDate(start)}`
    : `${formatDate(start)} – ${formatDate(end)}`;
}

/** How a lease stands: "Month to month since Dec 1, 2026", or when it runs. */
export function listedTerm(lease: ClosedLease, now: Date, nextStart?: Date | null) {
  const { start, end, monthly } = spanOf(lease, now, nextStart);
  return monthly && lease.status === 'ACTIVE' && monthly <= now
    ? `Month to month since ${formatDate(monthly)}`
    : term(monthly ?? start, end, Boolean(monthly));
}

export function money(value: { toString(): string }) {
  return formatMoney(Number(value.toString()));
}

export function statusLabel(status: LeaseStatus) {
  return { DRAFT: 'Draft', ACTIVE: 'Active', ENDED: 'Ended', TERMINATED: 'Terminated' }[status];
}

export function signLabel(status: ESignStatus) {
  return {
    NOT_SENT: 'Not sent',
    SENT: 'Sent · awaiting',
    PARTIALLY_SIGNED: 'Partially signed',
    SIGNED: 'Signed',
    DECLINED: 'Declined',
    SIGNED_ELSEWHERE: 'Signed',
  }[status];
}
