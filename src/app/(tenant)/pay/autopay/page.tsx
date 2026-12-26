import { EmptyState } from '@/components/RouteStates';
import { TENANT } from '@/components/shell/nav';
import { Alert } from '@/components/ui/Feedback';
import { requireTenantRole } from '@/lib/auth/access';
import { loadAutopay } from '@/lib/autopay/load';
import type { AutopayProblem } from '@/lib/autopay/settings';
import { db } from '@/lib/db/client';
import { startOfUtcDay } from '@/lib/ledger/core';
import { nearDay, passProcessingFees, savedMethods } from '@/lib/tenant-pay';
import styles from '../../tenant.module.css';
import { AutopayForm } from './AutopayForm';

export const dynamic = 'force-dynamic';

const problems: Record<Exclude<AutopayProblem, 'no-lease'> | 'failed', string> = {
  'rent-changed': 'The rent has changed since you opened the page. Check it and save again.',
  amount: 'Enter an amount greater than zero and no more than the rent.',
  roommate: 'Someone you live with already pays all of it. Choose a part.',
  method: 'That payment method could not be used.',
  unavailable: 'Payments aren’t set up yet. Ask your property manager.',
  failed: 'Autopay could not be saved. Try again.',
};

/** Their rent, paid by itself: turned on, changed and turned off here. */
export default async function AutopayPage({
  searchParams,
}: {
  searchParams: Promise<{ home?: string; notice?: string }>;
}) {
  const { organizationId, tenantId } = await requireTenantRole();
  const { home: unitId, notice = '' } = await searchParams;
  const now = new Date();
  const homes = tenantId ? await loadAutopay(organizationId, tenantId, now) : [];
  const home = unitId ? homes.find((one) => one.unitId === unitId) : homes[0];
  if (!tenantId || !home || (!home.on && !home.first.length))
    return <EmptyState title="No rent to come" action="See payments" href={TENANT.pay} />;
  const [methods, passFees, { name }] = await Promise.all([
    savedMethods(organizationId, tenantId),
    passProcessingFees(organizationId, db),
    db.organization.findUniqueOrThrow({
      where: { id: organizationId },
      select: { name: true },
    }),
  ]);
  const problem = problems[notice as keyof typeof problems];
  const today = startOfUtcDay(now);
  return (
    <>
      {problem && (
        <div className={styles.notice}>
          <Alert tone="error">{problem}</Alert>
        </div>
      )}
      <AutopayForm
        home={home}
        first={home.first.map((payment) => ({
          ...payment,
          day: payment.on <= today ? 'today' : `on ${nearDay(payment.on, now)}`,
        }))}
        methods={methods}
        passFees={passFees}
        landlord={name}
      />
    </>
  );
}
