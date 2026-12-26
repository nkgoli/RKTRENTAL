import { PaymentSettings } from '@/components/payments/PaymentSettings';
import { PageHeader } from '@/components/shell/PageHeader';
import { NoticeToast, pageFrom, paginate, Pagination } from '@/components/ui';
import { requireManagerRole } from '@/lib/auth/access';
import { db } from '@/lib/db/client';
import { lateFeesFrom, leaseFees } from '@/lib/ledger/automatic-fees';
import { onlinePayments } from '@/lib/payments/accounts';
import { cardFeeTerms } from '@/lib/payments/card-fee';
import { paymentSettings } from '@/lib/payments/settings';

export const dynamic = 'force-dynamic';

/** How rent comes in, and what the app does about it by itself. */
export default async function PaymentSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; notice?: string }>;
}) {
  const { organizationId } = await requireManagerRole();
  const [online, settings, autopays, states, since, leases, query] = await Promise.all([
    onlinePayments(organizationId),
    paymentSettings(organizationId),
    db.autopay.findMany({
      where: { organizationId, stoppedAt: null },
      select: { paymentMethod: { select: { type: true } } },
    }),
    db.property.findMany({
      where: { organizationId },
      distinct: ['state'],
      select: { state: true },
    }),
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
        actions={[]}
      />
      {query.notice === 'stripe-away' && (
        <NoticeToast tone="error" message="Stripe can’t be reached. Try again later." />
      )}
      <PaymentSettings
        online={{ ...online, detailsDue: online.detailsDue?.toISOString() ?? null }}
        cards={{
          taken: settings.takesCards,
          fee: settings.passProcessingFees,
          feeTerms: cardFeeTerms(states.map(({ state }) => state)),
        }}
        autopays={{
          all: autopays.length,
          byCard: autopays.filter(({ paymentMethod }) => paymentMethod.type === 'card').length,
        }}
        since={since?.toISOString() ?? null}
        leases={paginate(leases, page)}
      />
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
