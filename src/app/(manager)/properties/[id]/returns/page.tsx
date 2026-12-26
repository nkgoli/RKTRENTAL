import { notFound } from 'next/navigation';
import { loadExpenseList } from '@/components/returns/expense-view';
import { enterDueCosts, listRepeating } from '@/lib/expenses/repeats';
import { repeatingView } from '@/lib/expenses/view';
import { mortgageViews } from '@/lib/mortgages/view';
import { ReturnsWorkspace } from '@/components/workspace/ReturnsWorkspace';
import { requireManagerRole } from '@/lib/auth/access';
import { loadPropertyWorkspaceReturns } from '@/lib/metrics';
import { listMortgages } from '@/lib/mortgages/service';
import { propertiesDb } from '@/lib/properties/data';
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
  const [session, { id }, query] = await Promise.all([requireManagerRole(), params, searchParams]);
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
  const properties = propertiesDb(session.organizationId);
  const asked = { category: first(query.category), q: first(query.q), page: first(query.page) };
  const [property, workspaceReturns, unit, mortgages, expenses, repeating, names] =
    await Promise.all([
      loadProperty(session.organizationId, id),
      loadPropertyWorkspaceReturns(session.organizationId, id, period),
      unitId ? properties.getUnit(id, unitId) : null,
      listMortgages(session.organizationId, id),
      // They are entered for a property, not for a home.
      unitId
        ? null
        : loadExpenseList(session.organizationId, period, asked, { propertyId: id, now }),
      unitId ? [] : listRepeating(session.organizationId, id),
      unitId ? [] : properties.listPropertyNames(),
    ]);
  if (!property || !workspaceReturns || (unitId && !unit)) notFound();
  const returns = unit
    ? workspaceReturns.units.find((row) => row.unitId === unit.id)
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
      // An archived one is not among the others, and still has expenses to put right.
      properties={
        names.some((other) => other.id === id) ? names : [{ id, name: property.name }, ...names]
      }
      now={now}
    />
  );
}
