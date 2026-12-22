import { Button } from '@/components/ui/Button';
import Link from 'next/link';
import { getSession } from '@/lib/auth/server-session';
import { roleHome } from '@/lib/auth/policy';
import { AuthCard } from '../AuthCard';
import styles from '../auth.module.css';
import { signOutAction } from './actions';

export default async function SignOutPage() {
  const session = await getSession();
  return (
    <AuthCard
      title="Sign out"
      description={
        session ? `You are signed in as ${session.name}.` : 'You are already signed out.'
      }
    >
      {session ? (
        <form className={styles.form} action={signOutAction}>
          <Button type="submit" variant="primary" block>
            Sign out of RocketRental
          </Button>
          <Link className={styles.textLink} href={roleHome(session.role)}>
            Stay signed in
          </Link>
        </form>
      ) : (
        <Button href="/sign-in" variant="primary" block>
          Go to sign in
        </Button>
      )}
    </AuthCard>
  );
}
