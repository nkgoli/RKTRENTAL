import { redirect } from 'next/navigation';
import { Scene } from '@/components/art/Scene';
import { LeaseAgreementList, leaseAgreements } from '@/components/lease-signing/LeaseAgreementList';
import styles from '@/components/lease-signing/signing.module.css';
import { Icon } from '@/components/shell/Icons';
import { getSession } from '@/lib/auth/server-session';

export const dynamic = 'force-dynamic';

export default async function LeasesToSignPage() {
  const session = await getSession();
  if (!session) redirect('/sign-in?next=/sign');
  // Managers have every lease in their own workspace.
  if (session.role === 'MANAGER') redirect('/leases');
  const leases = await leaseAgreements(session);
  return (
    <div className={styles.list}>
      <header className={styles.listBar}>
        <span className="brand">
          <Icon name="brand" />
          RocketRental
        </span>
        <nav aria-label="Account">
          {session.role === 'TENANT' && <a href="/lease">My lease</a>}
          <a href="/sign-out">Sign out</a>
        </nav>
      </header>
      <main className={styles.listBody}>
        <header>
          <h1>Leases</h1>
          <Scene name="leases" />
        </header>
        {leases.length > 0 ? (
          <LeaseAgreementList rows={leases} tenantPortal={session.role === 'TENANT'} />
        ) : (
          <p className={styles.empty}>No leases yet.</p>
        )}
      </main>
    </div>
  );
}
