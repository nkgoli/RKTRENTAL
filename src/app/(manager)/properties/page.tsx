import { redirect } from 'next/navigation';
import { HomesView } from '@/components/homes/HomesView';
import { draftNotice } from '@/components/lease-create/draft-notice';
import { EmptyState } from '@/components/RouteStates';
import { NoticeToast } from '@/components/ui';
import { requireManagerRole } from '@/lib/auth/access';
import { db } from '@/lib/db/client';
import { sessionChannel } from '@/lib/mail/channel';
import { listVendors } from '@/lib/maintenance';
import { loadToday } from '@/lib/today/load';

type Search = Record<'add' | 'filter' | 'notice', string | string[] | undefined>;

export default async function HomesPage({ searchParams }: { searchParams: Promise<Search> }) {
  const session = await requireManagerRole();
  const { organizationId } = session;
  const { add, filter, notice } = await searchParams;
  // Addresses from before the homes had a page of their own.
  if (add === '1') redirect('/properties/new?returnTo=%2Fproperties');
  if (filter === 'archived') redirect('/properties/archived');
  if (filter === 'vacancies') redirect('/properties?only=vacant');
  const [today, vendors, mail, archived] = await Promise.all([
    loadToday(session),
    listVendors(organizationId),
    sessionChannel(session),
    db.property.count({ where: { organizationId, archivedAt: { not: null } } }),
  ]);
  const message = notice === 'property-archived' ? 'Property archived' : draftNotice(notice);
  return (
    <>
      {message && <NoticeToast message={message} />}
      {today.homes.buildings.length > 0 ? (
        <HomesView
          today={today}
          vendors={vendors.map(({ name }) => name)}
          email={mail.mode !== 'off'}
          archived={archived}
        />
      ) : (
        <EmptyState
          headingLevel={1}
          title="No homes yet"
          action="Add a home"
          href="/properties/new"
          variant="primary"
        />
      )}
    </>
  );
}
