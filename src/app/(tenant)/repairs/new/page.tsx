import { EmptyState } from '@/components/RouteStates';
import { TENANT } from '@/components/shell/nav';
import { Alert } from '@/components/ui/Feedback';
import { requireTenantRole } from '@/lib/auth/access';
import { own } from '@/lib/own';
import { managerContact } from '@/lib/tenant-portal';
import { canReport } from '../data';
import { MAX_PHOTOS, ONLY_WHILE } from '../format';
import { ReportForm } from './ReportForm';

export const dynamic = 'force-dynamic';

const problems: Record<string, string> = {
  invalid: 'Choose what it is and describe what happened.',
  'too-many-photos': `Add up to ${MAX_PHOTOS} photos.`,
  'bad-photo': 'Photos must be image files such as JPG or PNG.',
};

export default async function ReportRepairPage({
  searchParams,
}: {
  searchParams: Promise<{ notice?: string }>;
}) {
  const session = await requireTenantRole();
  const problem = own(problems, (await searchParams).notice);
  if (!session.tenantId || !(await canReport(session)))
    return <EmptyState title={ONLY_WHILE} action="See your lease" href={TENANT.lease} />;
  return (
    <>
      {problem && <Alert tone="error">{problem}</Alert>}
      <ReportForm manager={await managerContact(session.organizationId)} />
    </>
  );
}
