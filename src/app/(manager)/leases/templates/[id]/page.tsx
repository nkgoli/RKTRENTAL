import { notFound, redirect } from 'next/navigation';
import { TemplateEditor } from '@/components/template-editor/TemplateEditor';
import { requireArea } from '@/lib/auth/access';
import { listTemplates, templateForEditing } from '@/lib/lease-create/template-service';

export const dynamic = 'force-dynamic';

export default async function LeaseTemplateEditPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await requireArea('LEASING');
  const { id } = await params;
  if (id === 'new') redirect('/leases/templates?new=1');
  // Lists first: it moves an untouched stock lease to its current wording.
  const { properties, archived } = await listTemplates(session.organizationId);
  // Whoever wants to write on one that was put away brings it back first.
  if (archived.some((one) => one.id === id))
    redirect(`/leases/templates?template=${encodeURIComponent(id)}`);
  const template = await templateForEditing(session.organizationId, id);
  if (!template) notFound();
  return <TemplateEditor key={template.id} template={template} properties={properties} />;
}
