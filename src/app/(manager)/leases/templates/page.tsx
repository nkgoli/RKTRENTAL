import { PageHeader } from '@/components/shell/PageHeader';
import { requireManagerRole } from '@/lib/auth/access';
import { listTemplates } from '@/lib/lease-create/template-service';
import { TemplateLibrary } from './TemplateLibrary';

export const dynamic = 'force-dynamic';

export default async function LeaseTemplatesPage({
  searchParams,
}: {
  searchParams: Promise<{ new?: string }>;
}) {
  const session = await requireManagerRole();
  const [{ templates, properties }, search] = await Promise.all([
    listTemplates(session.organizationId),
    searchParams,
  ]);
  return (
    <>
      <PageHeader
        title="Lease templates"
        actions={[
          { label: 'All leases', href: '/leases' },
          { label: 'New template', href: '/leases/templates?new=1', primary: true, icon: 'plus' },
        ]}
      />
      <TemplateLibrary
        templates={templates}
        properties={properties}
        creating={search.new !== undefined}
      />
    </>
  );
}
