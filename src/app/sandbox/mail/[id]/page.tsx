import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import ws from '@/components/lease-document/workspace.module.css';
import { ActionGlyph, ToastProvider } from '@/components/ui';
import { requireManagerRole } from '@/lib/auth/access';
import { db } from '@/lib/db/client';
import type { MailKind } from '@/lib/mail/send';
import { NOTICE_KINDS } from '@/lib/notifications/kinds';
import { isSandboxEnabled } from '@/lib/providers/sandbox';
import { CopyMailLink } from './CopyMailLink';
import styles from './mail.module.css';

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
      <div className={ws.page}>
        <header className={ws.bar}>
          <span className={styles.icon} aria-hidden="true">
            <ActionGlyph name="mail" />
          </span>
          <div className={styles.about}>
            <h1>{mail.subject}</h1>
            <p>To {mail.recipient}</p>
          </div>
          <span className={styles.badge}>
            <span className="badge warning">Sandbox · not sent</span>
          </span>
          {link && <CopyMailLink link={link} />}
        </header>
        <iframe
          className={styles.mail}
          title={mail.subject}
          srcDoc={mail.html}
          sandbox="allow-popups allow-popups-to-escape-sandbox"
        />
      </div>
    </ToastProvider>
  );
}
