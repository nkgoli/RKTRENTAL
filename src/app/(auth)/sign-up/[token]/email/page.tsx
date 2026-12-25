import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { KeptMail } from '@/components/mail/KeptMail';
import { answerMail } from '@/lib/auth/sign-up';
import { mailHtml, mailSubject } from '@/lib/mail/layout';
import { publicOrigin } from '@/lib/mail/origin';
import { isSandboxEnabled } from '@/lib/providers/sandbox';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Sandbox email',
  referrer: 'no-referrer',
  robots: { index: false, follow: false },
};

/** What a sandbox would have emailed to whoever is signing up. Only they have this address. */
export default async function SignUpMailPage({ params }: { params: Promise<{ token: string }> }) {
  if (!isSandboxEnabled()) notFound();
  const request = await headers();
  const scheme = request.get('x-forwarded-proto')?.split(',')[0].trim() || 'http';
  // It goes to nobody but the browser that asked for it, so that browser's address is good enough.
  const origin = publicOrigin(`${scheme}://${request.get('host')}`, { signedIn: true });
  const mail = await answerMail((await params).token, origin);
  if (!mail) notFound();
  return (
    <KeptMail
      subject={mailSubject(mail.content)}
      recipient={mail.recipient}
      html={mailHtml(mail.content)}
    />
  );
}
