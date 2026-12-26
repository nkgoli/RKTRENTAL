import { NoHomes } from '@/components/homes/NoHomes';
import { LeasingView } from '@/components/leasing/LeasingView';
import { draftNotice } from '@/components/lease-create/draft-notice';
import { NoticeToast } from '@/components/ui';
import { requireArea } from '@/lib/auth/access';
import { loadLeasing } from '@/lib/leasing/load';

export default async function LeasingPage({
  searchParams,
}: {
  searchParams: Promise<{ home?: string | string[]; notice?: string }>;
}) {
  const [session, { home, notice }] = await Promise.all([requireArea('LEASING'), searchParams]);
  const leasing = await loadLeasing(session, new Date(), { asked: [home].flat()[0] });
  if (!leasing.any) return <NoHomes who={session} />;
  const message = draftNotice(notice);
  return (
    <>
      {message && <NoticeToast message={message} tone="success" />}
      <LeasingView leasing={leasing} />
    </>
  );
}
