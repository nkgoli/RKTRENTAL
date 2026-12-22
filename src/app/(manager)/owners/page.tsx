import { PageHeader } from '@/components/shell/PageHeader';
import { requireManagerRole } from '@/lib/auth/access';
import { sessionChannel } from '@/lib/mail/channel';
import { listOwnerRows } from '@/lib/owners/service';
import { PeopleTabs } from '../tenants/PeopleTabs';
import people from '../tenants/tenants.module.css';
import { OwnerList } from './OwnerList';

export default async function OwnersPage({
  searchParams,
}: {
  searchParams: Promise<{ add?: string }>;
}) {
  const session = await requireManagerRole();
  const [{ add }, owners, { mode }] = await Promise.all([
    searchParams,
    listOwnerRows(session.organizationId),
    sessionChannel(session),
  ]);
  return (
    <div className={people.scope}>
      <PageHeader
        title="People"
        actions={[{ label: 'Add owner', href: '/owners?add=1', primary: true, icon: 'plus' }]}
      />
      <PeopleTabs current="owners" />
      <OwnerList owners={owners} mode={mode} adding={add === '1'} viewerId={session.subjectId} />
    </div>
  );
}
