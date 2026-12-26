import { NoHomes } from '@/components/homes/NoHomes';
import { TodayView } from '@/components/today/TodayView';
import { NoticeToast } from '@/components/ui';
import { requireTeam } from '@/lib/auth/access';
import { may } from '@/lib/auth/areas';
import { sessionChannel } from '@/lib/mail/channel';
import { listVendors } from '@/lib/maintenance';
import { loadToday } from '@/lib/today/load';

export const dynamic = 'force-dynamic';

export default async function TodayPage({
  searchParams,
}: {
  searchParams: Promise<{ notice?: string | string[] }>;
}) {
  const session = await requireTeam();
  const [today, vendors, mail, { notice }] = await Promise.all([
    loadToday(session),
    may(session, 'REPAIRS') ? listVendors(session.organizationId) : [],
    sessionChannel(session),
    searchParams,
  ]);
  return today.homes.buildings.length > 0 || today.starting ? (
    <>
      {notice === 'property-saved' && <NoticeToast message="Home added" />}
      <TodayView
        today={today}
        vendors={vendors.map(({ name }) => name)}
        email={mail.mode !== 'off'}
      />
    </>
  ) : (
    <NoHomes who={session} />
  );
}
