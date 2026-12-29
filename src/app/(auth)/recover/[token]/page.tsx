import type { Metadata } from 'next';
import { Button } from '@/components/ui/Button';
import { recoveryUser } from '@/lib/auth/recovery';
import { AuthCard } from '../../AuthCard';
import { ResetPasswordForm } from '../ResetPasswordForm';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Reset your password',
  referrer: 'no-referrer',
  robots: { index: false, follow: false },
};

export default async function ResetPasswordPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const user = await recoveryUser(token);
  if (!user)
    return (
      <AuthCard title="Link expired" description="This link has expired or was already used.">
        <Button href="/recover" variant="primary" block>
          Request a new reset link
        </Button>
      </AuthCard>
    );
  const { back } = user;
  return (
    <AuthCard
      title={back ? 'Take back your email' : 'Choose a new password'}
      description={
        back
          ? `You sign in with ${back} again, and with a new password.`
          : 'Changing it signs you out on all devices.'
      }
    >
      <ResetPasswordForm token={token} back={!!back} />
    </AuthCard>
  );
}
