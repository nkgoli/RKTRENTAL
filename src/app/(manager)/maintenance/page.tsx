import Link from 'next/link';
import { initials } from '@/lib/properties/format';
import { newRepairHref, repairHref } from '@/lib/maintenance/navigation';
import { whereLabel } from '@/lib/maintenance/where';
import { priorityTones } from '@/components/maintenance/editor-view';
import { PageHeader } from '@/components/shell/PageHeader';
import { ScopeLine } from '@/components/workspace/ScopeLine';
import { scopeFilterFrom } from '@/lib/workspace/scope';
import { EmptyState } from '@/components/RouteStates';
import { Avatar, Badge, Dots, KanbanBoard, KanbanColumn, Ticket } from '@/components/ui';
import { SummaryBand } from '@/components/ui/SummaryBand';

import { requireArea } from '@/lib/auth/access';
import { dateIn } from '@/lib/reader-day';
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
  zone,
}: {
  returnTo: string;
  request: MaintenanceBoardRequest;
  /** Of whoever reads when it was reported. */
  zone?: string;
}) {
  const { property } = request;
  const vendor = request.vendor?.name ?? request.vendorName;
  const { photos } = request._count;
  return (
    <Ticket>
      <article id={`request-${request.id}`} className={styles.ticketContent}>
        <h3 className={styles.ticketTitle}>
          <Link className={styles.ticketLink} href={repairHref(request.id, returnTo)}>
            {request.title}
          </Link>
        </h3>
        <div className={styles.place}>
          <span>
            <Dots items={whereLabel(property, request.unit)} />
          </span>
        </div>
        <div className="row between">
          <Badge tone={priorityTones[request.priority]}>
            {request.priority[0] + request.priority.slice(1).toLowerCase()}
          </Badge>
          <span>
            {dateIn(zone, request.createdAt).toLocaleDateString('en-US', {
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
              <span>Unassigned</span>
            </>
          )}
        </div>
        {photos > 0 && (
          <span>
            {photos} {photos === 1 ? 'photo' : 'photos'}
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
  const [session, params] = await Promise.all([requireArea('REPAIRS'), searchParams]);
  const scope = scopeFilterFrom(params);
  const query = parseMaintenanceQuery(params);
  const list = await listMaintenancePage(session.organizationId, scope, query);
  const { requests, summary, statusCounts } = list;
  const hidden = { propertyId: scope.propertyId, unitId: scope.unitId };
  const createHref = newRepairHref(scope, `/maintenance${maintenanceQueryString(query, hidden)}`);
  return (
    <>
      <ScopeLine organizationId={session.organizationId} filter={scope} tab="maintenance" />
      <PageHeader
        title="Repairs"
        actions={[
          { label: 'New repair', href: createHref, primary: true, icon: 'plus' },
          { label: 'Vendors', href: '/maintenance/vendors' },
        ]}
      />
      <SummaryBand
        label="Repair summary"
        eyebrow="Open repairs"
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
      {list.isEmpty && <EmptyState title="No repairs yet" action="New repair" href={createHref} />}
      {!list.isEmpty && list.total === 0 && (
        <EmptyState
          title="No matching repairs"
          action="Show all"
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
                  <KanbanColumn key={column.status} title={column.title} count={count}>
                    {items.map((request) => (
                      <RequestTicket
                        key={request.id}
                        request={request}
                        returnTo={`/maintenance${maintenanceQueryString(query, hidden)}`}
                        zone={session.zone}
                      />
                    ))}
                    {items.length === 0 && (
                      <p className={styles.none}>{count ? 'None on this page' : 'No repairs'}</p>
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
