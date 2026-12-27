export type LeaseWindow = { startDate: Date; endDate: Date };

/** Lease dates are inclusive in the database. Adjacent terms do not overlap. */
export function overlaps(a: LeaseWindow, b: LeaseWindow): boolean {
  return a.startDate <= b.endDate && b.startDate <= a.endDate;
}

export function nextLeaseStart(endDate: Date): Date {
  return new Date(
    Date.UTC(endDate.getUTCFullYear(), endDate.getUTCMonth(), endDate.getUTCDate() + 1),
  );
}

export function renewalEnd(startDate: Date): Date {
  return new Date(
    Date.UTC(startDate.getUTCFullYear() + 1, startDate.getUTCMonth(), startDate.getUTCDate() - 1),
  );
}

export function parseLeaseDate(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? date : null;
}

/**
 * What to leave out of a lease that is only listed or counted: its whole agreement, which is far more
 * than all the rest of it, and what undoing an ending takes. Whoever shows, signs, renews or reopens a
 * lease does need it.
 */
export const agreementText = { termsSnapshot: true, takenRent: true, beforeEnd: true } as const;

const field = (value: unknown, key: string): unknown =>
  value && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined;

/** The lease this one renews: kept with a draft's work in progress, or with a finished lease's terms. */
export function renewedLeaseId(lease: {
  draft?: { data: unknown } | null;
  termsSnapshot: unknown;
}): string | null {
  const id = field(lease.draft?.data, 'renewId') ?? field(lease.termsSnapshot, 'renewsLeaseId');
  return typeof id === 'string' && id ? id : null;
}

export function dateInput(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function parseMoney(value: string): string | null {
  const match = /^(?:\$)?(\d{1,9})(?:\.(\d{1,2}))?$/.exec(value.trim().replaceAll(',', ''));
  if (!match) return null;
  return `${match[1]}.${(match[2] ?? '').padEnd(2, '0')}`;
}
