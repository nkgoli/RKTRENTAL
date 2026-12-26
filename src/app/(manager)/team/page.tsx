import { PageHeader } from '@/components/shell/PageHeader';
import { TeamList } from '@/components/team/TeamList';
import { requireManagerRole } from '@/lib/auth/access';
import { sessionChannel } from '@/lib/mail/channel';
import { listTeam } from '@/lib/team/service';
import people from '../tenants/tenants.module.css';

export default async function TeamPage({
  searchParams,
}: {
  searchParams: Promise<{ add?: string }>;
}) {
  const session = await requireManagerRole();
  const [{ add }, team, { mode }] = await Promise.all([
    searchParams,
    listTeam(session),
    sessionChannel(session),
  ]);
  return (
    <div className={people.scope}>
      <PageHeader title="Team" />
      <TeamList team={team} mode={mode} adding={add === '1'} />
    </div>
  );
}
