import { redirect } from 'next/navigation';
import { LeaseAgreementList, leaseAgreements } from '@/components/lease-signing/LeaseAgreementList';
import styles from '@/components/lease-signing/signing.module.css';
import { Icon } from '@/components/shell/Icons';
import { may, onTeam } from '@/lib/auth/areas';
import { roleHome } from '@/lib/auth/policy';
import { getSession } from '@/lib/auth/server-session';

export const dynamic = 'force-dynamic';

export default async function LeasesToSignPage() {
  const session = await getSession();
  if (!session) redirect('/sign-in?next=/sign');
  // Whoever works with leases has every one of them in the app.
  if (onTeam(session)) redirect(may(session, 'LEASING') ? '/leases' : roleHome(session.role));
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
          {session.several && <a href="/accounts">Switch account</a>}
          <a href="/sign-out">Sign out</a>
        </nav>
      </header>
      <main className={styles.listBody}>
        <h1>Leases</h1>
        {leases.length > 0 ? (
          <LeaseAgreementList rows={leases} tenantPortal={session.role === 'TENANT'} />
        ) : (
          <p className={styles.empty}>No leases yet.</p>
        )}
      </main>
    </div>
  );
}
