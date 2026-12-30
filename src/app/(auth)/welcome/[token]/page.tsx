import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { Button } from '@/components/ui/Button';
import { landingPage, readInvite } from '@/lib/auth/accounts';
import { sameEmail } from '@/lib/auth/email';
import { getSession } from '@/lib/auth/server-session';
import { loadCompany } from '@/lib/company/load';
import { AuthCard } from '../../AuthCard';
import styles from '../../auth.module.css';
import { PasswordForm } from '../../PasswordForm';
import { SignInForm } from '../../sign-in/SignInForm';
import { chooseFirstPasswordAction } from './actions';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Welcome',
  referrer: 'no-referrer',
  robots: { index: false, follow: false },
};

/** Where an emailed invite leads: a first password, then the lease waiting for them. */
export default async function WelcomePage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ lease?: string | string[] }>;
}) {
  const [{ token }, query] = await Promise.all([params, searchParams]);
  const invite = await readInvite(token);
  if (!invite)
    return (
      <AuthCard title="This link no longer works">
        <Button href="/recover" variant="primary" block>
          Get a new link
        </Button>
      </AuthCard>
    );
  const { user, used, known } = invite;
  const [next, company, session] = await Promise.all([
    landingPage(
      { organizationId: user.organizationId, subjectId: user.id, role: user.role },
      typeof query.lease === 'string' ? query.lease : '',
    ),
    loadCompany(user.organizationId),
    getSession(),
  ]);
  if (used) {
    // The link in the email keeps leading to the lease; from now on by signing in.
    if (session?.subjectId === user.id) redirect(next);
    return (
      <AuthCard title="Welcome back" company={company}>
        <SignInForm next={next} email={user.email} />
      </AuthCard>
    );
  }
  const lease = /^\/sign\/leases\/([^/]+)$/.exec(next)?.[1];
  return (
    <AuthCard title={`Welcome, ${user.tenant?.name ?? user.name}`} company={company}>
      <PasswordForm
        open={chooseFirstPasswordAction}
        token={token}
        email={user.email}
        known={known}
        lease={lease}
        submit={lease ? 'Continue to the lease' : 'Continue'}
        again={{ href: '/recover', label: 'Get a new link' }}
      />
      {session && !sameEmail(session.email, user.email) && (
        <p className={styles.footnote}>This signs {session.name} out.</p>
      )}
    </AuthCard>
  );
}
