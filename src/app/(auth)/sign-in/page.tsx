import Link from 'next/link';
import { redirect } from 'next/navigation';
import { roleHome } from '@/lib/auth/policy';
import { getSession } from '@/lib/auth/server-session';
import { signUpMode } from '@/lib/auth/sign-up';
import { AuthCard } from '../AuthCard';
import styles from '../auth.module.css';
import { SignInForm } from './SignInForm';

type SignInPageProps = {
  searchParams: Promise<{
    error?: string;
    loggedOut?: string;
    next?: string;
    email?: string;
    reset?: string;
  }>;
};

export default async function SignInPage({ searchParams }: SignInPageProps) {
  const session = await getSession();
  if (session) redirect(roleHome(session.role));
  const params = await searchParams;

  return (
    <AuthCard title="Welcome back">
      {params.reset === '1' && (
        <p className={styles.success} role="status">
          Your password has been changed. Sign in with your new password.
        </p>
      )}
      {params.loggedOut && (
        <p className={styles.success} role="status">
          You have been signed out.
        </p>
      )}

      <SignInForm
        next={params.next ?? ''}
        invalid={params.error === 'invalid'}
        email={params.email?.slice(0, 254) ?? ''}
      />
      <p className={styles.footnote}>
        {signUpMode() === 'off' ? (
          'Need an account? Ask your property manager.'
        ) : (
          <>
            New landlord? <Link href="/sign-up">Create an account</Link>
          </>
        )}
      </p>
    </AuthCard>
  );
}
