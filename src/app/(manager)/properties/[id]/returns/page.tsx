import { notFound } from 'next/navigation';
import { loadEntries } from '@/components/returns/entry-list';
import { mortgageViews } from '@/lib/mortgages/view';
import { ReturnsWorkspace } from '@/components/workspace/ReturnsWorkspace';
import { requireArea } from '@/lib/auth/access';
import { loadPropertyWorkspaceReturns } from '@/lib/metrics';
import { enterDueMoney } from '@/lib/money/due';
import { listMortgages } from '@/lib/mortgages/service';
import { propertiesDb } from '@/lib/properties/data';
import { entryProperties } from '@/lib/properties/places';
import { resolveReturnsPeriod } from '@/lib/returns/queries';
import { loadProperty } from '../property';
import { first, type WorkspaceSearch } from '../routing';

export default async function PropertyReturnsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<WorkspaceSearch>;
}) {
  const [session, { id }, query] = await Promise.all([requireArea('MONEY'), params, searchParams]);
  const unitId = first(query.unit);
  // Keep both report scopes in the workspace so its tabs, unit switcher and
  // browser history stay available. The report links to property-wide analysis.
  const now = new Date();
  await enterDueMoney({ organizationId: session.organizationId, now });
  const period = await resolveReturnsPeriod(
    session.organizationId,
    { period: first(query.period), from: first(query.from), to: first(query.to) },
    now,
    id,
  );
  const asked = {
    list: first(query.list),
    category: first(query.category),
    q: first(query.q),
    page: first(query.page),
  };
  const unit = unitId ? await propertiesDb(session.organizationId).getUnit(id, unitId) : undefined;
  // A house is all of its property.
  const of = { propertyId: id, unitId: unit && !unit.isImplicit ? unit.id : undefined };
  const [property, workspaceReturns, mortgages, entries, properties] = await Promise.all([
    loadProperty(session.organizationId, id),
    loadPropertyWorkspaceReturns(session.organizationId, id, period),
    listMortgages(session.organizationId, id),
    loadEntries(session.organizationId, period, asked, { ...of, now }),
    // One that is archived still has entries to put right.
    entryProperties(session.organizationId, { also: id }),
  ]);
  if (!property || !workspaceReturns || unit === null) notFound();
  const returns = of.unitId
    ? workspaceReturns.units.find((row) => row.unitId === of.unitId)
    : workspaceReturns.property;
  if (!returns) notFound();
  return (
    <ReturnsWorkspace
      key={first(query.value)}
      returns={returns}
      propertyId={id}
      propertyName={property.name}
      worth={workspaceReturns.worth}
      mortgages={mortgageViews(mortgages, [property], now)}
      entries={entries}
      properties={properties}
      asked={unitId ? { unit: unitId } : undefined}
      addingValue={first(query.value) === 'new'}
      now={now}
    />
  );
}
