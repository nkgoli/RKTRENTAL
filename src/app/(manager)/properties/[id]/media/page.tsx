import { notFound } from 'next/navigation';
import { requireTeam } from '@/lib/auth/access';
import { may } from '@/lib/auth/areas';
import { propertiesDb } from '@/lib/properties/data';
import { listWorkspacePhotos } from '@/lib/storage/service';
import { Card, CardHeader } from '@/components/ui';
import { WorkspaceMedia } from '@/components/workspace/WorkspaceMedia';
import { loadProperty } from '../property';

export default async function PropertyMediaPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ unit?: string }>;
}) {
  const [session, { id }, { unit: unitId }] = await Promise.all([requireTeam(), params, searchParams]);
  const record = unitId ? await propertiesDb(session.organizationId).getUnit(id, unitId) : await loadProperty(session.organizationId, id);
  if (!record) notFound();
  const target = unitId ? { kind: 'unit' as const, id: unitId } : { kind: 'property' as const, id };
  const photos = await listWorkspacePhotos(session.organizationId, target);
  // Everybody on the team sees what a home looks like. Its papers are for whoever works with leases.
  const papers = may(session, 'LEASING');
  return <Card>
    <CardHeader title={papers ? 'Photos & documents' : 'Photos'} />
    <WorkspaceMedia target={target} photos={photos} files={papers ? record.files : null} zone={session.zone} arranges={may(session, 'LEASING', 'REPAIRS')} />
  </Card>;
}
