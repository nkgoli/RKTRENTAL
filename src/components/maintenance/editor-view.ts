import type { BadgeTone } from '@/components/ui/Badge';
import {
  eventLabel,
  type EditorValues,
  type MaintenanceEditorData,
} from '@/lib/maintenance/editor';
import { whereLabel } from '@/lib/maintenance/where';
import { fileTitle } from '@/lib/storage/acts';

type Status = MaintenanceEditorData['status'];
type Priority = MaintenanceEditorData['priority'];

/** Board stages in order; Cancelled requests sit outside the steps. */
export const STATUS_STEPS = ['New', 'Assigned', 'In progress', 'Done'];
const STEP_INDEX: Record<Status, number> = {
  NEW: 0,
  ASSIGNED: 1,
  IN_PROGRESS: 2,
  DONE: 3,
  CANCELLED: -1,
};

export function statusStep(status: Status) {
  return STEP_INDEX[status];
}

export const statusTones: Record<Status, BadgeTone> = {
  NEW: 'neutral',
  ASSIGNED: 'info',
  IN_PROGRESS: 'info',
  DONE: 'success',
  CANCELLED: 'neutral',
};

export const priorityTones: Record<Priority, BadgeTone> = {
  LOW: 'neutral',
  NORMAL: 'neutral',
  HIGH: 'warning',
  URGENT: 'danger',
};

/** "Oct 20, 2026" in UTC, as a day that was typed is kept. */
export function openedDate(value: string) {
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(value));
}

/** "Kitchen sink leak · Maple Court · Unit 4B" */
export const requestMeta = (record: Pick<MaintenanceEditorData, 'title' | 'property' | 'unit'>) =>
  `${record.title} · ${whereLabel(record.property, record.unit)}`;

const OPEN: readonly Status[] = ['NEW', 'ASSIGNED', 'IN_PROGRESS'];

/** What of a form is saved. What its status has no day for stays as it was. */
export const fieldsSent = (
  status: Status,
  entered: boolean,
): readonly (keyof EditorValues & string)[] => [
  ...(['title', 'description', 'place', 'priority', 'status', 'vendor'] as const),
  ...(OPEN.includes(status) ? (['bookedFor'] as const) : []),
  ...(status === 'DONE' ? (['finishedOn'] as const) : []),
  // What a tenant sent says itself who told of it, and when.
  ...(entered ? (['tenantId', 'reportedOn'] as const) : []),
];

/**
 * The form after one of its fields was changed, and what follows from that: a new repair that somebody
 * comes for has been assigned, and one that nobody comes for any more is new again.
 */
export function edited(
  values: EditorValues,
  change: Partial<EditorValues>,
  saved: EditorValues,
  today: string,
): EditorValues {
  const next = { ...values, ...change };
  if (change.status !== undefined) {
    if (next.status === 'NEW') next.bookedFor = '';
    else if (values.status === 'NEW') next.bookedFor = saved.bookedFor;
    if (next.status !== values.status)
      next.finishedOn = next.status === 'DONE' ? saved.finishedOn || today : '';
  } else if (change.vendor !== undefined || change.bookedFor !== undefined) {
    const isTaken = Boolean(next.vendor.trim() || next.bookedFor);
    if (next.status === 'NEW' && isTaken) next.status = 'ASSIGNED';
    else if (next.status === 'ASSIGNED' && !isTaken) next.status = 'NEW';
  }
  return next;
}

/** "seed-photo.png · 1 photo" or "Photos · none added". */
export function photoLine(photos: MaintenanceEditorData['photos']) {
  if (!photos.length) return 'Photos · none added';
  const count = `${photos.length} ${photos.length === 1 ? 'photo' : 'photos'}`;
  const first = fileTitle(photos[0].file);
  return photos.length === 1
    ? `${first} · ${count}`
    : `${first} and ${photos.length - 1} more · ${count}`;
}

export type ActivityEntry = {
  id: string;
  title: string;
  createdAt: string;
  comment: boolean;
  author?: string;
  body?: string | null;
  /** A comment that says something else than at first. */
  edited: boolean;
  /** Whether whoever looks at it can put it right. */
  correctable: boolean;
};

/** Request events newest first, with stored photos summarised as one "attached" entry. */
export function activityEntries(record: Pick<MaintenanceEditorData, 'events' | 'photos'>) {
  const entries: ActivityEntry[] = record.events.map((event) => {
    const comment = event.kind === 'COMMENT';
    return {
      id: event.id,
      title:
        comment && event.actor?.name
          ? event.actor.name
          : event.kind === 'CREATED'
            ? 'Reported'
            : eventLabel(event),
      createdAt: event.createdAt,
      comment,
      author: !comment ? (event.actor?.name ?? undefined) : undefined,
      body: comment ? event.body : undefined,
      edited: comment && Boolean(event.editedAt),
      correctable: event.correctable,
    };
  });
  if (record.photos.length) {
    const latest = record.photos.reduce((last, photo) =>
      photo.createdAt > last.createdAt ? photo : last,
    );
    entries.push({
      id: 'photos',
      title: `${record.photos.length} ${record.photos.length === 1 ? 'photo' : 'photos'} attached`,
      createdAt: latest.createdAt,
      comment: false,
      author: record.photos.map(({ file }) => fileTitle(file)).join(', '),
      edited: false,
      correctable: false,
    });
  }
  return entries.sort((left, right) => right.createdAt.localeCompare(left.createdAt));
}
