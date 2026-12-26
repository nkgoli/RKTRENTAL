import { enteredByManager, residentsOf } from './reported';
import type { getMaintenanceEditor } from './service';

type EditorRecord = NonNullable<Awaited<ReturnType<typeof getMaintenanceEditor>>>;

/** Explicit JSON boundary shared by the initial page and immediate-action responses. */
export function serializeMaintenanceEditor(request: EditorRecord) {
  const { tenant, tenantId, unit, ...rest } = request;
  const { leases, ...home } = unit;
  const residents = residentsOf(leases);
  return {
    ...rest,
    unit: home,
    /** The tenant it came from; nobody when the manager found it. */
    reporter: tenant,
    /** Who is told of comments: the tenant it came from, while they live there. */
    hears: residents.find(({ id }) => id === tenantId)?.name ?? null,
    /** Whether a manager wrote it down, and can put right who it came from and when. */
    entered: enteredByManager({ tenantId, events: request.events }),
    /** Who it can have come from, also when they have moved out since. */
    residents:
      tenant && !residents.some(({ id }) => id === tenant.id) ? [...residents, tenant] : residents,
    createdAt: request.createdAt.toISOString(),
    updatedAt: request.updatedAt.toISOString(),
    completedAt: request.completedAt?.toISOString() ?? null,
    events: request.events.map((event) => ({ ...event, createdAt: event.createdAt.toISOString() })),
    photos: request.photos.map((photo) => ({ ...photo, createdAt: photo.createdAt.toISOString() })),
  };
}

export type MaintenanceEditorData = ReturnType<typeof serializeMaintenanceEditor>;
export type EditorValues = Pick<MaintenanceEditorData, 'title' | 'priority' | 'status'> & {
  description: string;
  vendorId: string;
  tenantId: string;
  /** "2026-12-03". */
  reportedOn: string;
};
export const editorValues = (request: MaintenanceEditorData): EditorValues => ({
  title: request.title,
  description: request.description ?? '',
  priority: request.priority,
  status: request.status,
  vendorId: request.vendorId ?? '',
  tenantId: request.reporter?.id ?? '',
  reportedOn: request.createdAt.slice(0, 10),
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

export function eventLabel(event: MaintenanceEditorData['events'][number]) {
  if (event.kind === 'CREATED') return 'Reported';
  if (event.kind === 'VENDOR_ASSIGNED')
    return `Vendor assigned${event.body ? ` · ${event.body}` : ''}`;
  if (event.kind === 'STATUS_CHANGED')
    return event.fromStatus && event.toStatus
      ? `${statusLabels[event.fromStatus]} → ${statusLabels[event.toStatus]}`
      : 'Status updated';
  if (event.kind === 'DETAILS_UPDATED') return 'Details updated';
  if (event.kind === 'COMMENT') return 'Comment added';
  return event.kind.replaceAll('_', ' ').toLowerCase();
}
