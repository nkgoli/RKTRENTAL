import { EmptyState } from '@/components/RouteStates';
import look from '@/components/look/look.module.css';
import { TENANT } from '@/components/shell/nav';
import { requireTenantRole } from '@/lib/auth/access';
import { db } from '@/lib/db/client';
import { own } from '@/lib/own';
import { savedMethods } from '@/lib/payments/methods';
import { providerOf } from '@/lib/payments/provider';
import { detailOf, nameOf, passProcessingFees } from '@/lib/tenant-pay';
import styles from '../../tenant.module.css';
import { AddMethods } from '../AddMethods';
import { PayIcon } from '../PayIcon';
import { PaymentNotice } from '../PaymentNotice';
import { RemoveMethod } from './RemoveMethod';

export const dynamic = 'force-dynamic';

const notices: Record<string, { tone: 'success' | 'error'; text: string }> = {
  'method-added': { tone: 'success', text: 'Payment method added.' },
  'method-failed': { tone: 'error', text: 'That payment method could not be added.' },
  'method-removed': { tone: 'success', text: 'Payment method removed.' },
  'method-in-use': { tone: 'error', text: 'Autopay pays with it. Choose another one there first.' },
};

/** What a tenant pays with: added and removed here. */
export default async function PaymentMethodsPage({
  searchParams,
}: {
  searchParams: Promise<{ notice?: string }>;
}) {
  const { organizationId, tenantId } = await requireTenantRole();
  const provider = await providerOf(organizationId);
  if (!tenantId || !provider)
    return (
      <EmptyState
        title="Online payments aren’t set up yet"
        action="See payments"
        href={TENANT.pay}
      />
    );
  const [methods, passFees, autopays] = await Promise.all([
    savedMethods({ organizationId, tenantId }, provider),
    passProcessingFees(organizationId, db),
    db.autopay.findMany({
      where: { organizationId, tenantId, stoppedAt: null },
      select: { paymentMethodId: true },
    }),
  ]);
  const notice = own(notices, (await searchParams).notice);
  return (
    <>
      {notice && <PaymentNotice {...notice} />}
      <section className={look.sec} aria-label="Payment methods">
        {methods.length > 0 && (
          <ul className={styles.options}>
            {methods.map((method) => (
              <li key={method.id} className={styles.option}>
                <PayIcon name={method.type} />
                <span>
                  <b>{nameOf(method.type)}</b>
                  <small>{detailOf(method)}</small>
                </span>
                {autopays.some(({ paymentMethodId }) => paymentMethodId === method.id) ? (
                  <a className={look.text} href={TENANT.autopay}>
                    Autopay
                  </a>
                ) : (
                  <RemoveMethod
                    id={method.id}
                    name={`${nameOf(method.type)} ${detailOf(method)}`.trim()}
                  />
                )}
              </li>
            ))}
          </ul>
        )}
        <AddMethods
          back={TENANT.methods}
          bankTakes={provider.bankTakes}
          passFees={passFees}
          more={methods.length > 0}
        />
      </section>
    </>
  );
}
