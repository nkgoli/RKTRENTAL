import { EmptyState } from '@/components/RouteStates';
import { TodayView } from '@/components/today/TodayView';
import { requireManagerRole } from '@/lib/auth/access';
import { listVendors } from '@/lib/maintenance';
import { loadToday } from '@/lib/today/load';

export const dynamic = 'force-dynamic';

export default async function TodayPage() {
  const session = await requireManagerRole();
  const [today, vendors] = await Promise.all([
    loadToday(session),
    listVendors(session.organizationId),
  ]);
  return today.homes.buildings.length > 0 ? (
    <TodayView today={today} vendors={vendors.map(({ name }) => name)} />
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
