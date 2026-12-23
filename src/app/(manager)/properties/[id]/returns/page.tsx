import { notFound } from 'next/navigation';
import { mortgageViews } from '@/components/returns/mortgage-view';
import { ReturnsWorkspace } from '@/components/workspace/ReturnsWorkspace';
import { requireManagerRole } from '@/lib/auth/access';
import { loadPropertyWorkspaceReturns } from '@/lib/metrics';
import { listMortgages } from '@/lib/mortgages/service';
import { propertiesDb } from '@/lib/properties/data';
import { resolveReturnsPeriod } from '@/lib/returns/queries';
import { first, type WorkspaceSearch } from '../routing';

export default async function PropertyReturnsPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<WorkspaceSearch>;
}) {
  const [session, { id }, query] = await Promise.all([requireManagerRole(), params, searchParams]);
  const unitId = first(query.unit);
  // Keep both report scopes in the workspace so its tabs, unit switcher and
  // browser history stay available. The report links to property-wide analysis.
  const now = new Date();
  const period = await resolveReturnsPeriod(
    session.organizationId,
    { period: first(query.period), from: first(query.from), to: first(query.to) },
    now,
    id,
  );
  const [property, workspaceReturns, unit, mortgages] = await Promise.all([
    propertiesDb(session.organizationId).getProperty(id),
    loadPropertyWorkspaceReturns(session.organizationId, id, period),
    unitId ? propertiesDb(session.organizationId).getUnit(id, unitId) : Promise.resolve(null),
    listMortgages(session.organizationId, id),
  ]);
  if (!property || !workspaceReturns || (unitId && !unit)) notFound();
  const returns = unit ? workspaceReturns.units.find((row) => row.unitId === unit.id) : workspaceReturns.property;
  if (!returns) notFound();
  return (
    <ReturnsWorkspace
      returns={returns}
      propertyId={id}
      propertyName={property.name}
      mortgages={mortgageViews(mortgages, [property], now)}
      now={now}
    />
  );
}
