import { notFound } from 'next/navigation';
import { PropertyListing } from '@/components/workspace/PropertyListing';
import { RentCompsPanel } from '@/components/rent-comps/RentCompsPanel';
import { requireArea } from '@/lib/auth/access';
import { loadPropertyWorkspaceReturns } from '@/lib/metrics';
import { propertiesDb } from '@/lib/properties/data';
import { resolvePeriod, periodKeyFrom } from '@/lib/returns/period';
import { loadProperty } from '../property';
import { first, type WorkspaceSearch } from '../routing';

export default async function PropertyListingPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<WorkspaceSearch>;
}) {
  const [session, { id }, query] = await Promise.all([requireArea('LEASING'), params, searchParams]);
  const unitId = first(query.unit);
  const period = resolvePeriod(periodKeyFrom(first(query.period)), new Date());
  const [property, workspaceReturns, unit] = await Promise.all([
    loadProperty(session.organizationId, id),
    loadPropertyWorkspaceReturns(session.organizationId, id, period),
    unitId ? propertiesDb(session.organizationId).getUnit(id, unitId) : Promise.resolve(null),
  ]);
  if (!property || !workspaceReturns || (unitId && !unit)) notFound();
  if (unit) return <RentCompsPanel organizationId={session.organizationId} zone={session.zone} unitId={unit.id} searchParams={query} propertyLevel={unit.isImplicit} subjectLabel={unit.isImplicit ? property.name : undefined} />;
  return <PropertyListing property={property} returns={workspaceReturns} organizationId={session.organizationId} zone={session.zone} searchParams={query} />;
}
