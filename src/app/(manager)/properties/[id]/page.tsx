import { notFound, redirect } from 'next/navigation';
import { NotesCard } from '@/components/notes/Notes';
import { NoticeToast } from '@/components/ui';
import { UnitOverview, PropertyOverview } from '@/components/workspace/WorkspaceOverview';
import { requireTeam } from '@/lib/auth/access';
import { may, runsAll } from '@/lib/auth/areas';
import { notesAbout } from '@/lib/notes/store';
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
  const { organizationId, zone } = session;
  const scope = { propertyId: id, unitId: unit && !unit.isImplicit ? unit.id : undefined };
  // A house is no more than its one home.
  const home = unit ?? property.units.find(({ isImplicit }) => isImplicit);
  const about = home ? { unitId: home.id } : { propertyId: id };
  const [timeline, payments, signals, written] = await Promise.all([
    may(session, 'LEASING')
      ? loadWorkspaceTimeline(organizationId, scope, new Date(), zone)
      : undefined,
    may(session, 'MONEY') ? loadPaymentsMonth(session.organizationId, scope) : undefined,
    data.getOverviewSignals(id, scope.unitId),
    notesAbout(organizationId, about, { zone }),
  ]);
  const notes = <NotesCard about={about} notes={written} heading="h3" />;

  if (unit && !unit.isImplicit) {
    const photos = await listWorkspacePhotos(session.organizationId, { kind: 'unit', id: unit.id });
    return (
      <UnitOverview
        who={session}
        unit={{ ...unit, photos }}
        timeline={timeline}
        payments={payments}
        signals={signals}
        notes={notes}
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
      <PropertyOverview
        who={session}
        property={{ ...property, photos }}
        owners={owners}
        timeline={timeline}
        payments={payments}
        signals={signals}
        unitsPage={first(query.unitsPage)}
        notes={notes}
      />
    </>
  );
}
