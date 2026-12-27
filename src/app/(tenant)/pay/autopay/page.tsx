import { EmptyState } from '@/components/RouteStates';
import { TENANT } from '@/components/shell/nav';
import { Button } from '@/components/ui/Button';
import { Alert } from '@/components/ui/Feedback';
import { requireTenantRole } from '@/lib/auth/access';
import { loadAutopay } from '@/lib/autopay/load';
import type { AutopayProblem } from '@/lib/autopay/settings';
import { settingsPath } from '@/lib/autopay/words';
import { db } from '@/lib/db/client';
import { startOfUtcDay } from '@/lib/ledger/core';
import { own } from '@/lib/own';
import { askAboutMethods, offerOf, savedMethods, unconfirmedMethods } from '@/lib/payments/methods';
import { providerOf } from '@/lib/payments/provider';
import { cardFees } from '@/lib/payments/settings';
import { nearDay } from '@/lib/tenant-pay';
import { ONLINE_OFF, Section } from '../../_components/parts';
import styles from '../../tenant.module.css';
import { CONFIRM_LATER } from '../Unconfirmed';
import { AutopayForm } from './AutopayForm';

export const dynamic = 'force-dynamic';

type Told = Exclude<AutopayProblem, 'no-lease' | 'unavailable'> | 'failed' | 'method-failed';
const problems: Record<Told, string> = {
  'rent-changed': 'The rent has changed since you opened the page. Check it and save again.',
  amount: 'Enter an amount greater than zero and no more than the rent.',
  roommate: 'Someone you live with already pays all of it. Choose a part.',
  method: 'That payment method could not be used.',
  failed: 'Autopay could not be saved. Try again.',
  'method-failed': 'That payment method could not be added.',
};

/** While nobody takes payments for their lease, it waits. It can be turned off all the same. */
function Paused({ unitId }: { unitId: string }) {
  return (
    <form className={styles.page} method="post" action="/pay/autopay/submit">
      <input type="hidden" name="home" value={unitId} />
      <Section title="Paused">
        <p className={styles.said}>{ONLINE_OFF}</p>
      </Section>
      <div className={styles.foot}>
        <Button type="submit" name="stop" value="yes" block>
          Turn off
        </Button>
      </div>
    </form>
  );
}

/** Their rent, paid by itself: turned on, changed and turned off here. */
export default async function AutopayPage({
  searchParams,
}: {
  searchParams: Promise<{ home?: string; notice?: string; method?: string }>;
}) {
  const { organizationId, tenantId } = await requireTenantRole();
  const { home: unitId, notice, method } = await searchParams;
  const now = new Date();
  const [homes, taker] = await Promise.all([
    tenantId ? loadAutopay(organizationId, tenantId, now) : [],
    providerOf(organizationId),
  ]);
  const home = unitId ? homes.find((one) => one.unitId === unitId) : homes[0];
  const provider = home?.onlineOff ? null : taker;
  if (!tenantId || !home || (!home.on && !home.first.length))
    return (
      <EmptyState
        title={provider ? 'No rent to come' : 'Online payments are off'}
        action="See payments"
        href={TENANT.pay}
      />
    );
  const problem = own(problems, notice);
  const said = (problem || notice === 'method-confirm') && (
    <div className={styles.notice}>
      <Alert tone={problem ? 'error' : 'success'}>{problem ?? CONFIRM_LATER}</Alert>
    </div>
  );
  if (!provider)
    return (
      <>
        {said}
        <Paused unitId={home.unitId} />
      </>
    );
  // They can come from the page on which they confirm a bank account.
  await askAboutMethods({ organizationId, tenantId });
  const [methods, unconfirmed, rateIn, { name }] = await Promise.all([
    savedMethods({ organizationId, tenantId }, provider),
    unconfirmedMethods({ organizationId, tenantId }, provider),
    cardFees(organizationId),
    db.organization.findUniqueOrThrow({
      where: { id: organizationId },
      select: { name: true },
    }),
  ]);
  const today = startOfUtcDay(now);
  return (
    <>
      {said}
      <AutopayForm
        home={home}
        first={home.first.map((payment) => ({
          ...payment,
          day: payment.on <= today ? 'today' : `on ${nearDay(payment.on, now)}`,
        }))}
        methods={methods}
        unconfirmed={unconfirmed}
        added={method}
        offer={offerOf(provider)}
        back={settingsPath(home.unitId)}
        feeRate={rateIn(home.state)}
        landlord={name}
      />
    </>
  );
}
