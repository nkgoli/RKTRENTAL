import { TemplatesView } from '@/components/templates/TemplatesView';
import { requireArea } from '@/lib/auth/access';
import { listTemplates } from '@/lib/lease-create/template-service';

export const dynamic = 'force-dynamic';

export default async function LeaseTemplatesPage() {
  const session = await requireArea('LEASING');
  return <TemplatesView list={await listTemplates(session.organizationId)} />;
}
