import { PaymentSettings } from '@/components/payments/PaymentSettings';
import { PageHeader } from '@/components/shell/PageHeader';
import { pageFrom, paginate, Pagination } from '@/components/ui';
import { requireManagerRole } from '@/lib/auth/access';
import { lateFeesFrom, leaseFees } from '@/lib/ledger/automatic-fees';

export const dynamic = 'force-dynamic';

/** What the app does about rent by itself. */
export default async function PaymentSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  const { organizationId } = await requireManagerRole();
  const [since, leases, query] = await Promise.all([
    lateFeesFrom(organizationId),
    leaseFees(organizationId),
    searchParams,
  ]);
  const page = pageFrom(query.page, leases.length);
  return (
    <>
      <PageHeader
        title="Payment settings"
        back={{ href: '/payments', label: 'Payments' }}
        actions={[{ label: 'Connected services', href: '/integrations#payments-providers' }]}
      />
      <PaymentSettings since={since?.toISOString() ?? null} leases={paginate(leases, page)} />
      <Pagination
        page={page}
        total={leases.length}
        noun="leases"
        scroll={false}
        href={(to) => `/payments/settings?page=${to}`}
      />
    </>
  );
}
