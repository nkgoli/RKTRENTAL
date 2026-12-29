import { notFound } from 'next/navigation';
import { PropertyMaintenanceList } from '@/components/workspace/panels/operations/PropertyMaintenanceList';
import { Button } from '@/components/ui/Button';
import { newRepairHref } from '@/lib/maintenance/navigation';
import { requireArea } from '@/lib/auth/access';
import {
  listMaintenancePage,
  parseMaintenanceQuery,
  maintenanceQueryString,
} from '@/lib/maintenance';
import { loadProperty } from '../property';
import { first, type WorkspaceSearch } from '../routing';

export default async function PropertyMaintenancePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<WorkspaceSearch>;
}) {
  const [session, { id: propertyId }, queryParams] = await Promise.all([
    requireArea('REPAIRS'),
    params,
    searchParams,
  ]);
  const property = await loadProperty(session.organizationId, propertyId);
  if (!property) notFound();

  const unitId = first(queryParams.unit);
  if (unitId && !property.units.some((unit) => unit.id === unitId)) notFound();

  const query = parseMaintenanceQuery(queryParams);
  const list = await listMaintenancePage(
    session.organizationId,
    { propertyId, ...(unitId ? { unitId } : {}) },
    query,
  );

  return (
    <div className="stack">
      <PropertyMaintenanceList
        propertyId={propertyId}
        list={list}
        query={query}
        unitId={unitId}
        zone={session.zone}
        createRequestControl={
          <Button
            variant="primary"
            size={list.isEmpty ? 'md' : 'sm'}
            icon={list.isEmpty ? undefined : 'plus'}
            href={newRepairHref(
              { propertyId, unitId },
              `/properties/${propertyId}/maintenance${maintenanceQueryString(query, { unit: unitId })}`,
            )}
          >
            New repair
          </Button>
        }
      />
    </div>
  );
}
