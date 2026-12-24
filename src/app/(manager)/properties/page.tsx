import { redirect } from 'next/navigation';
import { HomesView } from '@/components/homes/HomesView';
import { EmptyState } from '@/components/RouteStates';
import { NoticeToast } from '@/components/ui';
import { requireManagerRole } from '@/lib/auth/access';
import { db } from '@/lib/db/client';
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
  const [today, vendors, archived] = await Promise.all([
    loadToday(session),
    listVendors(organizationId),
    db.property.count({ where: { organizationId, archivedAt: { not: null } } }),
  ]);
  return (
    <>
      {notice === 'property-archived' && <NoticeToast message="Property archived" />}
      {today.homes.buildings.length > 0 ? (
        <HomesView today={today} vendors={vendors.map(({ name }) => name)} archived={archived} />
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
