import type { ReactNode } from 'react';
import ws from '@/components/lease-document/workspace.module.css';
import { ActionGlyph } from '@/components/ui';
import styles from './kept-mail.module.css';

/** An email a sandbox kept instead of sending it, as its reader would have seen it. */
export function KeptMail({
  subject,
  recipient,
  html,
  children,
}: {
  subject: string;
  recipient: string;
  html: string;
  /** What can be done with it. */
  children?: ReactNode;
}) {
  return (
    <div className={ws.page}>
      <header className={ws.bar}>
        <span className={styles.icon} aria-hidden="true">
          <ActionGlyph name="mail" />
        </span>
        <div className={styles.about}>
          <h1>{subject}</h1>
          <p>To {recipient}</p>
        </div>
        <span className={styles.badge}>
          <span className="badge warning">Sandbox · not sent</span>
        </span>
        {children}
      </header>
      <iframe
        className={styles.mail}
        title={subject}
        srcDoc={html}
        sandbox="allow-popups allow-popups-to-escape-sandbox"
      />
    </div>
  );
}
