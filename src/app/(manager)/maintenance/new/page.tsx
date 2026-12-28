import styles from '@/components/maintenance/issue-form.module.css';
import { notFound } from 'next/navigation';
import { NoHomes } from '@/components/homes/NoHomes';
import { MaintenanceIssueForm } from '@/components/maintenance/MaintenanceIssueForm';
import { PageHeader } from '@/components/shell/PageHeader';
import { requireArea } from '@/lib/auth/access';
import { listVendors, loadRepairPlaces } from '@/lib/maintenance';
import { maintenanceReturn, returnLabel } from '@/lib/maintenance/navigation';
import { startsAt } from '@/lib/maintenance/where';

export default async function NewRequestPage({
  searchParams,
}: {
  searchParams: Promise<{
    propertyId?: string;
    unitId?: string;
    whole?: string;
    tenantId?: string;
    returnTo?: string;
  }>;
}) {
  const [session, { propertyId, unitId, whole, tenantId, ...params }] = await Promise.all([
    requireArea('REPAIRS'),
    searchParams,
  ]);
  const { organizationId } = session;
  const [places, vendors] = await Promise.all([
    loadRepairPlaces(organizationId),
    listVendors(organizationId),
  ]);
  const place = startsAt(places, { propertyId, unitId, whole: Boolean(whole) });
  if (place === null) notFound();
  const returnTo = maintenanceReturn(params.returnTo);
  return (
    <>
      <PageHeader title="New repair" back={{ href: returnTo, label: returnLabel(returnTo) }} />
      {places.length ? (
        <div className={styles.layout}>
          <MaintenanceIssueForm
            // The building it was opened from, and no other.
            buildings={propertyId ? places.filter(({ id }) => id === propertyId) : places}
            vendors={vendors}
            startsAt={place}
            reportedBy={tenantId}
            returnTo={returnTo}
          />
        </div>
      ) : (
        <NoHomes who={session} />
      )}
    </>
  );
}
