import type { Member } from '@/lib/auth/areas';
import { dayIn } from '@/lib/reader-day';
import { fileEntry } from '@/lib/storage/acts';
import { formatDate } from '@/lib/tenants/format';
import { concerns } from './concerns';
import { correctable, enteredByManager } from './reported';
import type { getMaintenanceEditor } from './service';
import { whereValue } from './where';

type EditorRecord = NonNullable<Awaited<ReturnType<typeof getMaintenanceEditor>>>;

/** Explicit JSON boundary shared by the initial page and immediate-action responses. */
export function serializeMaintenanceEditor(
  { tenant, tenantId, photos, events, completedAt, ...request }: EditorRecord,
  viewer: Member & { subjectId: string; zone?: string },
) {
  return {
    ...request,
    /** The tenant it came from; nobody when the manager found it. */
    reporter: tenant && { id: tenant.id, name: tenant.name },
    /** Who is told of comments: the tenant it came from, while they live there. */
    hears:
      tenant && concerns(tenant, { ...request, unitId: request.unit?.id ?? null })
        ? tenant.name
        : null,
    /** Whether a manager wrote it down, and can put right who it came from and when. */
    entered: enteredByManager({ tenantId, events }),
    createdAt: request.createdAt.toISOString(),
    updatedAt: request.updatedAt.toISOString(),
    /** Days, like "2026-12-29": when it was reported and finished, for whoever looks at it. */
    reportedOn: dayIn(viewer.zone, request.createdAt),
    finishedOn: completedAt && dayIn(viewer.zone, completedAt),
    bookedFor: request.bookedFor?.toISOString().slice(0, 10) ?? null,
    events: events.map(({ actor, ...event }) => ({
      ...event,
      actor: actor && { name: actor.name, role: actor.role },
      createdAt: event.createdAt.toISOString(),
      editedAt: event.editedAt?.toISOString() ?? null,
      /** Whether whoever looks at it can put it right. */
      correctable: correctable(viewer, { kind: event.kind, actor }),
    })),
    photos: photos.flatMap(({ createdAt, document }) => {
      const file = document && fileEntry(document);
      return file ? [{ file, createdAt: createdAt.toISOString() }] : [];
    }),
  };
}

export type MaintenanceEditorData = ReturnType<typeof serializeMaintenanceEditor>;
export type EditorValues = Pick<MaintenanceEditorData, 'title' | 'priority' | 'status'> & {
  description: string;
  /** "unit:" or "property:", and its id. */
  place: string;
  vendor: string;
  /** Days, like "2026-12-03", or empty. */
  bookedFor: string;
  finishedOn: string;
  tenantId: string;
  reportedOn: string;
};
export const editorValues = (request: MaintenanceEditorData): EditorValues => ({
  title: request.title,
  description: request.description ?? '',
  place: whereValue({ unitId: request.unit?.id ?? null, propertyId: request.propertyId }),
  priority: request.priority,
  status: request.status,
  vendor: request.vendor?.name ?? request.vendorName ?? '',
  bookedFor: request.bookedFor ?? '',
  finishedOn: request.finishedOn ?? '',
  tenantId: request.reporter?.id ?? '',
  reportedOn: request.reportedOn,
});

export const statusLabels = {
  NEW: 'New',
  ASSIGNED: 'Assigned',
  IN_PROGRESS: 'In progress',
  DONE: 'Done',
  CANCELLED: 'Cancelled',
} as const;
export const priorityLabels = {
  LOW: 'Low',
  NORMAL: 'Normal',
  HIGH: 'High',
  URGENT: 'Urgent',
} as const;

export function eventLabel(
  event: Pick<MaintenanceEditorData['events'][number], 'kind' | 'body' | 'fromStatus' | 'toStatus'>,
) {
  if (event.kind === 'CREATED') return 'Reported';
  if (event.kind === 'VENDOR_ASSIGNED')
    return `Vendor assigned${event.body ? ` · ${event.body}` : ''}`;
  if (event.kind === 'VENDOR_REMOVED')
    return `Vendor removed${event.body ? ` · ${event.body}` : ''}`;
  if (event.kind === 'BOOKED' && event.body)
    return `Booked for ${formatDate(new Date(`${event.body}T00:00:00Z`))}`;
  if (event.kind === 'MOVED') return event.body ?? 'Moved';
  if (event.kind === 'STATUS_CHANGED')
    return event.fromStatus && event.toStatus
      ? `${statusLabels[event.fromStatus]} → ${statusLabels[event.toStatus]}`
      : 'Status updated';
  if (event.kind === 'DETAILS_UPDATED') return 'Details updated';
  if (event.kind === 'COMMENT') return 'Comment added';
  return event.kind.replaceAll('_', ' ').toLowerCase();
}
