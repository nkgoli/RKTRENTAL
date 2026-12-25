import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getSession } from '@/lib/auth/server-session';
import { legalPages, signUpMode } from '@/lib/auth/sign-up';
import { AuthCard } from '../AuthCard';
import styles from '../auth.module.css';
import { SignUpForm } from './SignUpForm';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Create an account' };

/** Where a landlord opens an account of their own. Tenants and owners are invited. */
export default async function SignUpPage() {
  if (signUpMode() === 'off') redirect('/sign-in');
  const session = await getSession();
  if (session?.role === 'MANAGER') redirect('/dashboard');
  return (
    <AuthCard title="Create an account">
      <SignUpForm name={session?.name} email={session?.email} legal={legalPages()} />
      <p className={styles.footnote}>
        Have an account? <Link href="/sign-in">Sign in</Link>
        <br />
        Tenants get an invite from their landlord.
      </p>
    </AuthCard>
  );
}
