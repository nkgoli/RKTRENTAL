/**
 * Pure rules for the Overview lease summary: each unit's leases as past / current / next / draft
 * entries by the day in UTC, with date-relative wording that counts from the reader's own day.
 */
export type TimelineLease = {
  id: string;
  unitId: string;
  status: 'DRAFT' | 'ACTIVE' | 'ENDED' | 'TERMINATED';
  startDate: Date;
  endDate: Date;
  /** It goes from month to month today, so its end date says nothing. */
  monthly?: boolean;
  /** Not held to the end it was written with: once it is over, its end date is the day it was. */
  goesOn?: boolean;
  monthlyRent: number;
  tenantName: string | null;
};

export type TimelineUnit = { id: string; label: string };

export type SegmentKind = 'past' | 'current' | 'next' | 'draft' | 'vacant';

export type TimelineSegment = {
  kind: SegmentKind;
  start: Date;
  end: Date;
  /** Left edge and width as percentages of the axis. */
  left: number;
  width: number;
  leaseId?: string;
  tenantName?: string | null;
  monthlyRent?: number;
  /** Original lease status, retained so terminal leases can say Ended/Terminated. */
  status?: TimelineLease['status'];
  monthly?: boolean;
  goesOn?: boolean;
};

export type TimelineRow = { unitId: string; label: string; segments: TimelineSegment[] };

export type Timeline = {
  start: Date;
  end: Date;
  /** The reader's day, normalized to UTC midnight. */
  today: Date;
  /** Percentage position of today on the axis. */
  todayPct: number;
  rows: TimelineRow[];
};

const DAY = 86_400_000;
const utcDay = (date: Date) => Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());

/** Whole days from one calendar day to another, independent of the local time zone. */
export function daysBetween(from: Date, to: Date): number {
  return Math.round((utcDay(to) - utcDay(from)) / DAY);
}

export function leaseKind(
  lease: Pick<TimelineLease, 'status' | 'startDate' | 'endDate' | 'monthly'>,
  today: number,
): SegmentKind {
  if (lease.status === 'DRAFT') return 'draft';
  if (lease.status === 'ENDED' || lease.status === 'TERMINATED') return 'past';
  if (lease.startDate.getTime() > today) return 'next';
  if (lease.endDate.getTime() < today && !lease.monthly) return 'past';
  return 'current';
}

const statusLabels: Record<SegmentKind, string> = {
  current: 'Current',
  next: 'Upcoming',
  draft: 'Draft',
  past: 'Past',
  vacant: 'Vacant',
};

/** A lease that ended before its scheduled term, or was terminated. */
export function isTerminalStatus(status: TimelineLease['status'] | undefined): status is 'ENDED' | 'TERMINATED' {
  return status === 'ENDED' || status === 'TERMINATED';
}

/** Explicit, text-first status for a lease or unit. Terminal leases keep their own wording. */
export function leaseStatusLabel(kind: SegmentKind, status?: TimelineLease['status']): string {
  if (kind === 'past' && status === 'ENDED') return 'Ended';
  if (kind === 'past' && status === 'TERMINATED') return 'Terminated';
  return statusLabels[kind];
}

function months(days: number): string {
  const count = Math.max(1, Math.round(days / 30.44));
  return `${count} month${count === 1 ? '' : 's'}`;
}

/**
 * Date-relative wording for a lease, always measured from the timeline's supplied date.
 * A lease that ends today stays current and reads "Ends today"; a lease that ended today
 * reads "Ended today". A terminal lease keeps its own status wording and never measures
 * elapsed time from a scheduled end date that may not be the actual ending date.
 */
export function leaseTiming(
  kind: SegmentKind,
  start: Date,
  end: Date,
  today: Date,
  status?: TimelineLease['status'],
  monthly = false,
): string {
  const startDays = daysBetween(today, start);
  const endDays = daysBetween(today, end);
  switch (kind) {
    case 'current':
      if (monthly) return 'Month to month';
      if (endDays <= 0) return 'Ends today';
      if (endDays === 1) return 'Ends tomorrow';
      if (endDays < 60) return `Ends in ${endDays} days`;
      return `${months(endDays)} remaining`;
    case 'next':
      if (startDays <= 0) return 'Starts today';
      if (startDays === 1) return 'Starts tomorrow';
      if (startDays < 60) return `Starts in ${startDays} days`;
      return `Starts in ${months(startDays)}`;
    case 'past':
      if (isTerminalStatus(status)) {
        const label = status === 'ENDED' ? 'Ended' : 'Terminated';
        return endDays > 0 ? `${label} early` : label;
      }
      if (endDays === 0) return 'Ended today';
      if (endDays === -1) return 'Ended yesterday';
      if (endDays > -60) return `Ended ${Math.abs(endDays)} days ago`;
      return `Ended ${months(Math.abs(endDays))} ago`;
    case 'draft':
      if (startDays > 0) return `${leaseTiming('next', start, end, today)} · not signed`;
      return 'Not yet signed';
    case 'vacant':
      return 'No lease on file';
  }
}

/** The unit's present state: a current lease wins, then an upcoming one, then a draft. */
export function unitLeaseStatus(segments: TimelineSegment[]): SegmentKind {
  if (segments.some((segment) => segment.kind === 'current')) return 'current';
  if (segments.some((segment) => segment.kind === 'next')) return 'next';
  if (segments.some((segment) => segment.kind === 'draft')) return 'draft';
  return 'vacant';
}

export function buildTimeline(
  units: TimelineUnit[],
  leases: TimelineLease[],
  now: Date,
  /** Where somebody reads it, as a date in UTC. */
  readOn = now,
): Timeline {
  const today = utcDay(now);
  // Keep the axis readable when a lease runs for decades: clamp to a window around today.
  const clamp = (time: number) => Math.min(Math.max(time, today - 730 * DAY), today + 1095 * DAY);
  const times = leases.flatMap((l) => [clamp(l.startDate.getTime()), clamp(l.endDate.getTime())]);
  const axisStart = Math.min(today - 90 * DAY, ...times);
  const axisEnd = Math.max(today + 120 * DAY, ...times);
  const span = axisEnd - axisStart || DAY;
  const pct = (time: number) => ((time - axisStart) / span) * 100;
  const segment = (kind: SegmentKind, start: number, end: number, lease?: TimelineLease): TimelineSegment => ({
    kind,
    start: new Date(start),
    end: new Date(end),
    left: pct(clamp(start)),
    width: Math.max(pct(clamp(end)) - pct(clamp(start)), 0.8),
    ...(lease
      ? {
          leaseId: lease.id,
          tenantName: lease.tenantName,
          monthlyRent: lease.monthlyRent,
          status: lease.status,
          monthly: lease.monthly,
          goesOn: lease.goesOn,
        }
      : {}),
  });

  /** One from month to month runs at least until today. */
  const endOf = (lease: TimelineLease) =>
    lease.monthly ? Math.max(today, lease.endDate.getTime()) : lease.endDate.getTime();

  const rows = units.map((unit): TimelineRow => {
    const own = leases
      .filter((l) => l.unitId === unit.id)
      .sort((a, b) => a.startDate.getTime() - b.startDate.getTime());
    const segments = own.map((lease) =>
      segment(leaseKind(lease, today), lease.startDate.getTime(), endOf(lease), lease));
    // Vacant gaps are measured against signed leases only; a draft does not occupy the unit.
    const held = own.filter((l) => l.status !== 'DRAFT');
    let cursor = held.length && held[0].startDate.getTime() <= today ? held[0].startDate.getTime() : axisStart;
    if (!held.length) {
      segments.push(segment('vacant', axisStart, axisEnd));
    } else {
      for (const lease of held) {
        if (lease.startDate.getTime() > cursor + DAY) segments.push(segment('vacant', cursor, lease.startDate.getTime()));
        cursor = Math.max(cursor, endOf(lease));
      }
      if (cursor < today) segments.push(segment('vacant', cursor, today));
    }
    segments.sort((a, b) => a.start.getTime() - b.start.getTime() || (a.kind === 'vacant' ? -1 : 1));
    return { unitId: unit.id, label: unit.label, segments };
  });

  const read = utcDay(readOn);
  return { start: new Date(axisStart), end: new Date(axisEnd), today: new Date(read), todayPct: pct(read), rows };
}
