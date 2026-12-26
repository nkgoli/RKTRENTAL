import { redirect } from 'next/navigation';
import { HomesView } from '@/components/homes/HomesView';
import { NoHomes } from '@/components/homes/NoHomes';
import { draftNotice } from '@/components/lease-create/draft-notice';
import { NoticeToast } from '@/components/ui';
import { requireTeam } from '@/lib/auth/access';
import { may, mayOpen } from '@/lib/auth/areas';
import { db } from '@/lib/db/client';
import { sessionChannel } from '@/lib/mail/channel';
import { listVendors } from '@/lib/maintenance';
import { loadToday } from '@/lib/today/load';

type Search = Record<'add' | 'filter' | 'notice', string | string[] | undefined>;

export default async function HomesPage({ searchParams }: { searchParams: Promise<Search> }) {
  const session = await requireTeam();
  const { organizationId } = session;
  const { add, filter, notice } = await searchParams;
  // Addresses from before the homes had a page of their own.
  if (add === '1') redirect('/properties/new?returnTo=%2Fproperties');
  if (filter === 'archived') redirect('/properties/archived');
  if (filter === 'vacancies') redirect('/properties?only=vacant');
  const [today, vendors, mail, archived] = await Promise.all([
    loadToday(session),
    may(session, 'REPAIRS') ? listVendors(organizationId) : [],
    sessionChannel(session),
    mayOpen(session, '/properties/archived')
      ? db.property.count({ where: { organizationId, archivedAt: { not: null } } })
      : 0,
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
        <NoHomes who={session} />
      )}
    </>
  );
}
