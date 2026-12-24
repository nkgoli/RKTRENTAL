import Link from 'next/link';
import { Badge, type BadgeTone } from '@/components/ui/Badge';
import type { MailChannel } from '@/lib/mail/channel';
import type { ChannelState, Channels } from './model';
import { TestEmail } from './TestEmail';
import styles from './Reminders.module.css';

const MODES: Record<ChannelState['mode'], { tone: BadgeTone; label: string }> = {
  sandbox: { tone: 'warning', label: 'Sandbox · not delivered' },
  live: { tone: 'success', label: 'Live' },
  unavailable: { tone: 'neutral', label: 'Not set up' },
};

/** Set up wrongly, which takes more than a status to say. */
const problem = ({ code, message }: ChannelState) =>
  code && code !== 'TRANSPORT_UNCONFIGURED' ? message : null;

/** How emails and texts leave the app, on Integrations: one row and one status each. */
export function ChannelSetup({
  channels: { EMAIL: email, SMS: sms },
  mail,
  automatic,
}: {
  channels: Channels;
  /** Emails that lead into the app, which need more than a mail server. */
  mail: MailChannel;
  /** How many kinds of email go out by themselves. */
  automatic: number;
}) {
  const status = ({ mode }: ChannelState) => (
    <Badge tone={MODES[mode].tone}>{MODES[mode].label}</Badge>
  );
  const problems = {
    email:
      email.mode === 'live' && mail.mode === 'off'
        ? 'Invites, leases and automatic emails aren’t sent until ROCKETRENTAL_APP_URL is set.'
        : problem(email),
    sms: problem(sms),
  };
  return (
    <section
      className={styles.setup}
      id="payment-reminders"
      aria-labelledby="channel-setup-heading"
    >
      <h2 id="channel-setup-heading">Email and texts</h2>
      <div className="card">
        <ul className={styles.channelList}>
          <li>
            <span>
              <strong>Email</strong> <span className={styles.muted}>· SMTP</span>
            </span>
            {mail.mode === 'off' ? status(email) : <TestEmail>{status(email)}</TestEmail>}
            {problems.email && <p className={styles.channelError}>{problems.email}</p>}
          </li>
          <li>
            <span>
              <strong>Text message</strong> <span className={styles.muted}>· Twilio SMS</span>
            </span>
            {status(sms)}
            {problems.sms && <p className={styles.channelError}>{problems.sms}</p>}
          </li>
          <li>
            <span>
              <strong>Automatic emails</strong>{' '}
              <span className={styles.muted}>· {automatic ? `${automatic} on` : 'off'}</span>
            </span>
            <Link
              className="btn btn-secondary btn-sm"
              href="/notifications/automatic"
              aria-label="Choose automatic emails"
            >
              Choose
            </Link>
          </li>
        </ul>
        <details className="disclosure plain">
          <summary>Setup steps</summary>
          <ol className={styles.setupSteps}>
            <li>
              On the server, set <code>ROCKETRENTAL_SANDBOX=false</code> and{' '}
              <code>REMINDERS_LIVE_ENABLED=true</code>.
            </li>
            <li>
              For email, add <code>ROCKETRENTAL_APP_URL</code> and your mail server:{' '}
              <code>ROCKETRENTAL_SMTP_HOST</code>, <code>_PORT</code>, <code>_USER</code>,{' '}
              <code>_PASSWORD</code> and <code>_FROM</code> (
              <code>docs/notifications/email.md</code>
              ).
            </li>
            <li>
              For texts, connect a Twilio account (
              <code>docs/notifications/payment-reminders.md</code>). Tenants opt in to texts.
            </li>
          </ol>
        </details>
      </div>
    </section>
  );
}
