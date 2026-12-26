import { LocalTime } from '@/components/lease-document/LocalTime';
import { WayTo } from '@/components/shell/WayTo';
import type { MailStatus } from '@/lib/mail/status';
import styles from './mail.module.css';

/** What became of an email: when it left, or that it did not. A sandbox shows the email instead. */
export function MailNote({ mail, name }: { mail: MailStatus; name: string }) {
  if (mail.state === 'kept')
    return (
      <WayTo page={`/sandbox/mail/${mail.id}`} instead={<span>Kept, not sent</span>}>
        <a
          className={styles.view}
          href={`/sandbox/mail/${mail.id}`}
          target="_blank"
          rel="noopener"
          aria-label={`View email to ${name}`}
        >
          View email
        </a>
      </WayTo>
    );
  if (mail.state === 'failed') return <span className={styles.bad}>Email failed</span>;
  if (mail.state === 'unsure') return <span className={styles.warn}>Email unconfirmed</span>;
  return (
    <span>
      Emailed <LocalTime value={mail.at} dateOnly />
    </span>
  );
}
