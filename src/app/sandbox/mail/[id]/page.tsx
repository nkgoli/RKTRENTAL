import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { CopyMailLink } from '@/components/mail/CopyMailLink';
import { KeptMail } from '@/components/mail/KeptMail';
import { ToastProvider } from '@/components/ui';
import { requireManagerRole } from '@/lib/auth/access';
import { db } from '@/lib/db/client';
import type { MailKind } from '@/lib/mail/send';
import { NOTICE_KINDS } from '@/lib/notifications/kinds';
import { isSandboxEnabled } from '@/lib/providers/sandbox';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Sandbox email',
  referrer: 'no-referrer',
  robots: { index: false, follow: false },
};

/** Password resets are left out: nobody but their owner has any business with those. */
const SHOWN: MailKind[] = [
  'ACCOUNT_INVITE',
  'LEASE_SIGN',
  'LEASE_SIGNED',
  'RENEWAL_OFFER',
  'LISTING_QUESTION',
  'APPLICATION',
  'DECLINE',
  'CONDITION',
  'DEPOSIT',
  'AUTOPAY',
  'MESSAGE',
  'REPAIR',
  'RULE',
  'TEST',
  ...NOTICE_KINDS,
];

/** An email a sandbox kept instead of sending it, as its reader would have seen it. */
export default async function SandboxMailPage({ params }: { params: Promise<{ id: string }> }) {
  const { organizationId } = await requireManagerRole();
  if (!isSandboxEnabled()) notFound();
  const mail = await db.emailDelivery.findFirst({
    where: { id: (await params).id, organizationId, kind: { in: SHOWN }, status: 'RECORDED' },
  });
  if (!mail?.html) notFound();
  // Its own line in the text; a name that looks like a link never has one.
  const link = /^https?:\/\/\S+$/m.exec(mail.body)?.[0];
  return (
    <ToastProvider>
      <KeptMail subject={mail.subject} recipient={mail.recipient} html={mail.html}>
        {link && <CopyMailLink link={link} />}
      </KeptMail>
    </ToastProvider>
  );
}
