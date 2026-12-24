import Link from 'next/link';
import { HomeArt, homeKind } from '@/components/art/HomeArt';
import { REPAIR_HUES } from '@/components/art/hues';
import { initials, unitLabel } from '@/lib/properties/format';
import { maintenanceFormHref } from '@/lib/maintenance/navigation';
import { withRequestPhotos } from '@/components/maintenance/request-photos';
import { PageHeader } from '@/components/shell/PageHeader';
import { ScopedWorkspace } from '@/components/workspace/ScopedWorkspace';
import { scopeFilterFrom } from '@/lib/workspace/scope';
import { EmptyState } from '@/components/RouteStates';
import { Avatar, Badge, Dots, KanbanBoard, KanbanColumn, Ticket } from '@/components/ui';
import { SummaryBand } from '@/components/ui/SummaryBand';

import { requireManagerRole } from '@/lib/auth/access';
import {
  listMaintenancePage,
  parseMaintenanceQuery,
  maintenanceQueryString,
  type MaintenanceBoardRequest,
  type MaintenanceListParams,
} from '@/lib/maintenance';
import {
  MaintenanceFilters,
  MaintenanceListFooter,
} from '@/components/maintenance/MaintenanceListControls';
import styles from './maintenance.module.css';

const columns = [
  { status: 'NEW', title: 'New' },
  { status: 'ASSIGNED', title: 'Assigned' },
  { status: 'IN_PROGRESS', title: 'In progress' },
  { status: 'DONE', title: 'Done' },
  { status: 'CANCELLED', title: 'Cancelled' },
] as const;

function RequestTicket({
  request,
  returnTo,
}: {
  returnTo: string;
  request: MaintenanceBoardRequest;
}) {
  const priorityTone =
    request.priority === 'URGENT' ? 'danger' : request.priority === 'HIGH' ? 'warning' : 'info';
  const { property } = request;
  const vendor = request.vendor?.name ?? request.vendorName;
  return (
    <Ticket>
      <article id={`request-${request.id}`} className={styles.ticketContent}>
        <h3 className={styles.ticketTitle}>
          <Link
            className={styles.ticketLink}
            href={maintenanceFormHref(request.propertyId, request.unit.id, returnTo, request.id)}
          >
            {request.title}
          </Link>
        </h3>
        <div className={styles.place}>
          <span className={styles.home}>
            <HomeArt seed={property.id} kind={homeKind(property._count.units)} />
          </span>
          <span>
            <Dots items={unitLabel(property, request.unit)} />
          </span>
        </div>
        <div className="row between">
          <Badge tone={priorityTone}>
            {request.priority[0] + request.priority.slice(1).toLowerCase()}
          </Badge>
          <span>
            {request.createdAt.toLocaleDateString('en-US', {
              month: 'short',
              day: 'numeric',
              timeZone: 'UTC',
            })}
          </span>
        </div>
        <div className={styles.vendor}>
          {vendor ? (
            <>
              <Avatar initials={initials(vendor)} size="sm" />
              <span>{vendor}</span>
            </>
          ) : (
            <>
              <span className={styles.unassigned} aria-hidden="true" />
              <span>Unassigned</span>
            </>
          )}
        </div>
        {request.photos.length > 0 && (
          <span>
            {request.photos.length} {request.photos.length === 1 ? 'photo' : 'photos'}
          </span>
        )}
      </article>
    </Ticket>
  );
}
export default async function MaintenancePage({
  searchParams,
}: {
  searchParams: Promise<{ propertyId?: string; unitId?: string } & MaintenanceListParams>;
}) {
  const [session, params] = await Promise.all([requireManagerRole(), searchParams]);
  const scope = scopeFilterFrom(params);
  const query = parseMaintenanceQuery(params);
  const list = await listMaintenancePage(session.organizationId, scope, query);
  const { summary, statusCounts } = list;
  const requests = await withRequestPhotos(session.organizationId, list.requests);
  const hidden = { propertyId: scope.propertyId, unitId: scope.unitId };
  const createHref = maintenanceFormHref(
    scope.propertyId,
    scope.unitId,
    `/maintenance${maintenanceQueryString(query, hidden)}`,
  );
  return (
    <>
      <ScopedWorkspace
        organizationId={session.organizationId}
        filter={scope}
        activeTab="maintenance"
      />
      <PageHeader
        title="Maintenance"
        actions={[{ label: 'New request', href: createHref, primary: true, icon: 'plus' }]}
      />
      <SummaryBand
        scene="maintenance"
        label="Repair request summary"
        eyebrow="Open repair requests"
        value={`${summary.open} open`}
        detail={`Across ${summary.openProperties} ${summary.openProperties === 1 ? 'property' : 'properties'}`}
        stats={[
          {
            label: 'Urgent',
            value: summary.urgent,
            detail: summary.firstUrgent
              ? `${summary.firstUrgent.title} · ${summary.firstUrgent.property.name}`
              : undefined,
          },
          { label: 'Completed this week', value: summary.completedThisWeek },
        ]}
      />
      <MaintenanceFilters action="/maintenance" hidden={hidden} query={query} />
      {list.isEmpty && (
        <EmptyState
          scene="maintenance"
          title="No repair requests yet"
          action="Create a request"
          href={createHref}
        />
      )}
      {!list.isEmpty && list.total === 0 && (
        <EmptyState
          scene="maintenance"
          title="No repair requests match this view"
          action="Show all requests"
          href={`/maintenance${maintenanceQueryString({ allHistory: true, page: 1 }, hidden)}`}
        />
      )}
      {list.total > 0 && (
        <div id="requests" className={styles.board}>
          <KanbanBoard>
            {columns
              .filter((column) => column.status !== 'CANCELLED' || statusCounts.CANCELLED)
              .map((column) => {
                const items = requests.filter((request) => request.status === column.status);
                const count = statusCounts[column.status] ?? 0;
                return (
                  <KanbanColumn
                    key={column.status}
                    title={column.title}
                    hue={REPAIR_HUES[column.status]}
                    count={count}
                  >
                    {items.map((request) => (
                      <RequestTicket
                        key={request.id}
                        request={request}
                        returnTo={`/maintenance${maintenanceQueryString(query, hidden)}`}
                      />
                    ))}
                    {items.length === 0 && (
                      <p className={styles.none}>{count ? 'None on this page' : 'No requests'}</p>
                    )}
                  </KanbanColumn>
                );
              })}
          </KanbanBoard>
        </div>
      )}
      <MaintenanceListFooter
        action="/maintenance"
        hidden={hidden}
        query={query}
        page={list.page}
        pageCount={list.pageCount}
        total={list.total}
      />
    </>
  );
}
