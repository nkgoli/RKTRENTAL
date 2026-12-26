import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { Icon, type IconName } from '@/components/shell/Icons';
import { accountsFor, describeAccounts } from '@/lib/auth/choose';
import { accountsOf } from '@/lib/auth/logins';
import { safeRedirectTarget } from '@/lib/auth/policy';
import { getSession } from '@/lib/auth/server-session';
import type { AuthRole } from '@/lib/auth/session';
import { AuthCard } from '../AuthCard';
import styles from '../auth.module.css';
import { openAccountAction } from './actions';

export const metadata: Metadata = { title: 'Accounts' };

const KIND: Record<AuthRole, { label: string; icon: IconName }> = {
  MANAGER: { label: 'Landlord', icon: 'homes' },
  HELPER: { label: 'Helper', icon: 'tenants' },
  OWNER: { label: 'Owner', icon: 'leasing' },
  TENANT: { label: 'Tenant', icon: 'home' },
  ADMIN: { label: 'Administrator', icon: 'user' },
};

/** Somebody's homes and the one they rent are accounts of their own. This is where they choose. */
export default async function AccountsPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const query = await searchParams;
  const next = typeof query.next === 'string' ? query.next : '';
  const session = await getSession();
  if (!session) redirect(next ? `/sign-in?${new URLSearchParams({ next })}` : '/sign-in');
  const accounts = await accountsOf(session);
  if (accounts.length < 2) redirect(safeRedirectTarget(next, session.role));
  const meant = await accountsFor(accounts, next);
  const rows = await describeAccounts(meant.length ? meant : accounts);

  return (
    <AuthCard title="Choose an account">
      <form action={openAccountAction}>
        <input type="hidden" name="next" value={next} />
        <ul className={styles.accounts}>
          {rows.map(({ id, role, title }) => (
            <li key={id}>
              <button type="submit" name="account" value={id}>
                <Icon name={KIND[role].icon} size={22} />
                <span>
                  <b>{title}</b>
                  <small>{KIND[role].label}</small>
                </span>
                <Icon name="right" size={18} />
              </button>
            </li>
          ))}
        </ul>
      </form>
    </AuthCard>
  );
}
