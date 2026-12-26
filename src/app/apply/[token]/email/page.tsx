import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { KeptMail } from '@/components/mail/KeptMail';
import { applicantMail } from '@/lib/listings/apply';
import { mailHtml, mailSubject } from '@/lib/mail/layout';
import { originOf, publicOrigin } from '@/lib/mail/origin';
import { isSandboxEnabled } from '@/lib/providers/sandbox';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Sandbox email',
  referrer: 'no-referrer',
  robots: { index: false, follow: false },
};

/** What a sandbox would have emailed to whoever wants to apply. Only they have this address. */
export default async function ApplyMailPage({ params }: { params: Promise<{ token: string }> }) {
  if (!isSandboxEnabled()) notFound();
  // It goes to nobody but the browser that asked for it, so that browser's address is good enough.
  const origin = publicOrigin(originOf(await headers()), { signedIn: true });
  const mail = await applicantMail((await params).token, origin);
  if (!mail) notFound();
  return (
    <KeptMail
      subject={mailSubject(mail.content)}
      recipient={mail.recipient}
      html={mailHtml(mail.content)}
    />
  );
}
