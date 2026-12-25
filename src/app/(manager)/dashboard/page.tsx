import { EmptyState } from '@/components/RouteStates';
import { TodayView } from '@/components/today/TodayView';
import { NoticeToast } from '@/components/ui';
import { requireManagerRole } from '@/lib/auth/access';
import { sessionChannel } from '@/lib/mail/channel';
import { listVendors } from '@/lib/maintenance';
import { loadToday } from '@/lib/today/load';

export const dynamic = 'force-dynamic';

export default async function TodayPage({
  searchParams,
}: {
  searchParams: Promise<{ notice?: string | string[] }>;
}) {
  const session = await requireManagerRole();
  const [today, vendors, mail, { notice }] = await Promise.all([
    loadToday(session),
    listVendors(session.organizationId),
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
    <EmptyState
      headingLevel={1}
      title="No homes yet"
      action="Add a home"
      href="/properties/new"
      variant="primary"
    />
  );
}
