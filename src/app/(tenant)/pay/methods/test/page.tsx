import { notFound } from 'next/navigation';
import look from '@/components/look/look.module.css';
import { cx } from '@/components/ui/cx';
import { requireTenantRole } from '@/lib/auth/access';
import { addedPath, backTo } from '@/lib/payments/paths';
import { providerOf } from '@/lib/payments/provider';
import { TEST_METHODS } from '@/lib/providers/mock';
import { lastDigits } from '@/lib/tenant-pay/core';
import { Section } from '../../../_components/parts';
import styles from '../../../tenant.module.css';
import { PayIcon } from '../../PayIcon';

export const dynamic = 'force-dynamic';

/** Stands in for the page of a real provider: nobody enters a number here. */
export default async function TestMethodsPage({
  searchParams,
}: {
  searchParams: Promise<{ type?: string; back?: string }>;
}) {
  const { organizationId } = await requireTenantRole();
  if ((await providerOf(organizationId))?.name !== 'mock') notFound();
  const query = await searchParams;
  const type = query.type === 'card' ? 'card' : 'ach';
  const back = backTo(query.back);
  return (
    <Section
      title={type === 'card' ? 'Add a card' : 'Add a bank account'}
      side={<span className={look.mute}>Test payments</span>}
    >
      <div className={styles.options}>
        {TEST_METHODS[type].map(({ id, last4, says }) => (
          <a key={id} className={styles.option} href={addedPath(id, back)}>
            <PayIcon name={type} />
            <span>
              <b>{lastDigits(last4)}</b>
              <small>{says}</small>
            </span>
          </a>
        ))}
      </div>
      <a className={cx('btn btn-secondary', styles.wide)} href={back}>
        Cancel
      </a>
    </Section>
  );
}
