/** The emails tenants get without anybody pressing a button. Safe in the browser. */
export const NOTICE_KINDS = ['RENT_DUE', 'RENT_LATE', 'REPAIR_UPDATE', 'LEASE_RENEWAL'] as const;
export type NoticeKind = (typeof NOTICE_KINDS)[number];

/** How many days before rent is due, and before a lease ends. */
export const RENT_DUE_DAYS = 3;
export const LEASE_END_DAYS = 30;
/** Rent is announced as late within these days of turning late, or not at all. */
export const LATE_NEWS_DAYS = 7;

export const NOTICES: Record<NoticeKind, { label: string; when: string }> = {
  RENT_DUE: { label: 'Rent due', when: `${RENT_DUE_DAYS} days before` },
  RENT_LATE: { label: 'Rent late', when: 'after the grace period' },
  REPAIR_UPDATE: { label: 'Repair updates', when: 'when the status changes' },
  LEASE_RENEWAL: { label: 'Lease ending', when: `${LEASE_END_DAYS} days before` },
};
