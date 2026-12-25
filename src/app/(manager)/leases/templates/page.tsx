import { TemplatesView } from '@/components/templates/TemplatesView';
import { requireManagerRole } from '@/lib/auth/access';
import { listTemplates } from '@/lib/lease-create/template-service';

export const dynamic = 'force-dynamic';

export default async function LeaseTemplatesPage() {
  const session = await requireManagerRole();
  return <TemplatesView list={await listTemplates(session.organizationId)} />;
}
