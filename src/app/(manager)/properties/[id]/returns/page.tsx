import { notFound } from 'next/navigation';
import { loadExpenseList } from '@/components/returns/expense-view';
import { enterDueCosts, listRepeating } from '@/lib/expenses/repeats';
import { repeatingView } from '@/lib/expenses/view';
import { mortgageViews } from '@/lib/mortgages/view';
import { ReturnsWorkspace } from '@/components/workspace/ReturnsWorkspace';
import { requireArea } from '@/lib/auth/access';
import { loadPropertyWorkspaceReturns } from '@/lib/metrics';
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
  await enterDueCosts({ organizationId: session.organizationId, now });
  const period = await resolveReturnsPeriod(
    session.organizationId,
    { period: first(query.period), from: first(query.from), to: first(query.to) },
    now,
    id,
  );
  const asked = { category: first(query.category), q: first(query.q), page: first(query.page) };
  const unit = unitId ? await propertiesDb(session.organizationId).getUnit(id, unitId) : undefined;
  // A house is all of its property.
  const of = { propertyId: id, unitId: unit && !unit.isImplicit ? unit.id : undefined };
  const [property, workspaceReturns, mortgages, expenses, repeating, properties] =
    await Promise.all([
      loadProperty(session.organizationId, id),
      loadPropertyWorkspaceReturns(session.organizationId, id, period),
      listMortgages(session.organizationId, id),
      loadExpenseList(session.organizationId, period, asked, { ...of, now }),
      listRepeating(session.organizationId, of),
      // One that is archived still has expenses to put right.
      entryProperties(session.organizationId, { also: id }),
    ]);
  if (!property || !workspaceReturns || unit === null) notFound();
  const returns = of.unitId
    ? workspaceReturns.units.find((row) => row.unitId === of.unitId)
    : workspaceReturns.property;
  if (!returns) notFound();
  return (
    <ReturnsWorkspace
      returns={returns}
      propertyId={id}
      propertyName={property.name}
      mortgages={mortgageViews(mortgages, [property], now)}
      expenses={expenses}
      repeating={repeating.map(repeatingView)}
      properties={properties}
      asked={unitId ? { unit: unitId } : undefined}
      now={now}
    />
  );
}
