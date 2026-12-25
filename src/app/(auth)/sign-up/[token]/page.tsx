import type { Metadata } from 'next';
import { Button } from '@/components/ui/Button';
import { sameEmail } from '@/lib/auth/email';
import { getSession } from '@/lib/auth/server-session';
import { readSignUp } from '@/lib/auth/sign-up';
import { AuthCard } from '../../AuthCard';
import styles from '../../auth.module.css';
import { PasswordForm } from '../../PasswordForm';
import { createAccountAction } from './actions';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Create an account',
  referrer: 'no-referrer',
  robots: { index: false, follow: false },
};

/** Where the link in a sign-up email leads: a password, and the account is there. */
export default async function FinishSignUpPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const [asked, session] = await Promise.all([readSignUp(token), getSession()]);
  if (!asked)
    return (
      <AuthCard title="This link no longer works">
        <Button href="/sign-up" variant="primary" block>
          Start again
        </Button>
      </AuthCard>
    );
  return (
    <AuthCard title={`Welcome, ${asked.name}`}>
      <PasswordForm
        open={createAccountAction}
        token={token}
        email={asked.email}
        known={asked.known}
        submit="Create account"
        again={{ href: '/sign-up', label: 'Start again' }}
      />
      {session && !sameEmail(session.email, asked.email) && (
        <p className={styles.footnote}>This signs {session.name} out.</p>
      )}
    </AuthCard>
  );
}
