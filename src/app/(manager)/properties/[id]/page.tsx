import { notFound, redirect } from 'next/navigation';
import { Alert, NoticeToast } from '@/components/ui';
import { UnitOverview, PropertyOverview } from '@/components/workspace/WorkspaceOverview';
import { requireTeam } from '@/lib/auth/access';
import { may, runsAll } from '@/lib/auth/areas';
import { propertiesDb } from '@/lib/properties/data';
import { listWorkspacePhotos } from '@/lib/storage/service';
import { loadPaymentsMonth, loadWorkspaceTimeline } from '@/lib/workspace/timeline-data';
import { loadProperty } from './property';
import { first, legacyTabDestination, type WorkspaceSearch } from './routing';

export default async function PropertyOverviewPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<WorkspaceSearch>;
}) {
  const [session, { id }, query] = await Promise.all([requireTeam(), params, searchParams]);
  if (first(query.tab) !== undefined) redirect(legacyTabDestination(id, query));
  const unitId = first(query.unit);
  const data = propertiesDb(session.organizationId);
  const [property, owners, unit] = await Promise.all([
    loadProperty(session.organizationId, id),
    // Whoever runs the company says whose a property is.
    unitId || !runsAll(session) ? Promise.resolve([]) : data.listOwners(),
    unitId ? data.getUnit(id, unitId) : Promise.resolve(null),
  ]);
  if (!property || (unitId && !unit)) notFound();
  const scope = { propertyId: id, unitId: unit && !unit.isImplicit ? unit.id : undefined };
  const [timeline, payments, signals] = await Promise.all([
    may(session, 'LEASING') ? loadWorkspaceTimeline(session.organizationId, scope) : undefined,
    may(session, 'MONEY') ? loadPaymentsMonth(session.organizationId, scope) : undefined,
    data.getOverviewSignals(id, scope.unitId),
  ]);

  if (unit && !unit.isImplicit) {
    const photos = await listWorkspacePhotos(session.organizationId, { kind: 'unit', id: unit.id });
    const canDelete =
      !unit.isImplicit &&
      unit.leaseHistory.length === 0 &&
      unit.maintenance.length === 0 &&
      unit.files.length === 0 &&
      unit.photos.length === 0;
    return (
      <UnitOverview
        who={session}
        unit={{ ...unit, photos }}
        canDelete={canDelete}
        timeline={timeline}
        payments={payments}
        signals={signals}
      />
    );
  }

  const photos = await listWorkspacePhotos(session.organizationId, {
    kind: 'property',
    id: property.id,
  });
  const notice = first(query.notice);
  return (
    <>
      {notice === 'property-saved' && <NoticeToast message="Property saved" />}
      {notice === 'property-analysis-saved' && (
        <NoticeToast message="Property and its ROI analysis saved" />
      )}
      {notice === 'unit-deleted' && <NoticeToast message="Unit deleted" />}
      {notice === 'unit-delete-blocked' && (
        <Alert tone="warning">
          This unit has linked records or is the single-family home unit, so it could not be
          deleted.
        </Alert>
      )}
      <PropertyOverview
        who={session}
        property={{ ...property, photos }}
        owners={owners}
        timeline={timeline}
        payments={payments}
        signals={signals}
        unitsPage={first(query.unitsPage)}
      />
    </>
  );
}
