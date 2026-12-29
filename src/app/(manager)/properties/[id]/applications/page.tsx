import { ApplicationsPanel, tabScope } from '@/components/workspace/panels/leasing';
import { requireArea } from '@/lib/auth/access';
import { first, type WorkspaceSearch } from '../routing';

export default async function PropertyApplicationsPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<WorkspaceSearch>;
}) {
  const [session, { id }, query] = await Promise.all([requireArea('LEASING'), params, searchParams]);
  return <ApplicationsPanel
    organizationId={session.organizationId}
    zone={session.zone}
    scope={tabScope(id, query)}
    hideArchived={first(query.hideArchived) === '1'}
    notice={first(query.notice)}
    page={first(query.page)}
  />;
}
