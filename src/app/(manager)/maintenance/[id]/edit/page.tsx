import { notFound } from 'next/navigation';
import { requireArea } from '@/lib/auth/access';
import { listVendors, loadRepairPlaces } from '@/lib/maintenance';
import { getMaintenanceEditor } from '@/lib/maintenance/service';
import { serializeMaintenanceEditor } from '@/lib/maintenance/editor';
import { maintenanceReturn } from '@/lib/maintenance/navigation';
import { MaintenanceEditor } from '@/components/maintenance/MaintenanceEditor';

export default async function EditRequestPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ returnTo?: string }>;
}) {
  const [session, { id }, { returnTo }] = await Promise.all([
    requireArea('REPAIRS'),
    params,
    searchParams,
  ]);
  const { organizationId } = session;
  const request = await getMaintenanceEditor(organizationId, id);
  if (!request) notFound();
  const [buildings, vendors] = await Promise.all([
    loadRepairPlaces(organizationId),
    listVendors(organizationId),
  ]);
  return (
    <MaintenanceEditor
      initial={serializeMaintenanceEditor(request, session)}
      buildings={buildings}
      vendors={vendors}
      returnTo={maintenanceReturn(returnTo)}
    />
  );
}
