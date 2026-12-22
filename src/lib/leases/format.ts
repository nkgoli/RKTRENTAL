import type { ESignStatus, LeaseStatus } from '@prisma/client';
import { formatDate, formatMoney, unitLabel } from '@/lib/properties/format';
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

/** The term in a list of leases. Without an end, the end date is only how far rent is charged. */
export function listedTerm(
  lease: Pick<LeaseListItem, 'status' | 'startDate' | 'endDate'>,
  openEnded: boolean,
) {
  return openEnded && lease.status === 'ACTIVE'
    ? `Month to month · charged through ${formatDate(lease.endDate)}`
    : term(lease.startDate, lease.endDate, openEnded && lease.status === 'DRAFT');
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
  }[status];
}
