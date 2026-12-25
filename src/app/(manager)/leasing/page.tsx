import { LeasingView } from '@/components/leasing/LeasingView';
import { EmptyState } from '@/components/RouteStates';
import { draftNotice } from '@/components/lease-create/draft-notice';
import { NoticeToast } from '@/components/ui';
import { requireManagerRole } from '@/lib/auth/access';
import { loadLeasing } from '@/lib/leasing/load';

export default async function LeasingPage({
  searchParams,
}: {
  searchParams: Promise<{ home?: string | string[]; notice?: string }>;
}) {
  const [{ organizationId }, { home, notice }] = await Promise.all([
    requireManagerRole(),
    searchParams,
  ]);
  const leasing = await loadLeasing(organizationId, new Date(), { asked: [home].flat()[0] });
  if (!leasing.any)
    return (
      <EmptyState
        headingLevel={1}
        title="No homes yet"
        action="Add a home"
        href="/properties/new"
        variant="primary"
      />
    );
  const message = draftNotice(notice);
  return (
    <>
      {message && <NoticeToast message={message} tone="success" />}
      <LeasingView leasing={leasing} />
    </>
  );
}
