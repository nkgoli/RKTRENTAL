import { notFound, redirect } from 'next/navigation';
import { requireManagerRole } from '@/lib/auth/access';
import { listTemplates, templateForEditing } from '@/lib/lease-create/template-service';
import { TemplateEditor } from './TemplateEditor';

export const dynamic = 'force-dynamic';

export default async function LeaseTemplateEditPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const session = await requireManagerRole();
  const [{ id }, { tab }] = await Promise.all([params, searchParams]);
  if (id === 'new') redirect('/leases/templates?new=1');
  // Lists first: it moves an untouched stock lease to its current wording.
  const { properties } = await listTemplates(session.organizationId);
  const template = await templateForEditing(session.organizationId, id);
  if (!template) notFound();
  return (
    <TemplateEditor
      key={template.id}
      template={template}
      properties={properties}
      initialTab={tab === 'properties' || tab === 'fees' ? tab : 'values'}
    />
  );
}
