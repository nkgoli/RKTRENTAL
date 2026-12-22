'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { MailNote } from '@/components/mail/MailNote';
import { Badge, Button, Card, ConfirmDialog, cx, useToast } from '@/components/ui';
import type { TenantLogin } from '@/lib/auth/accounts';
import type { MailChannel } from '@/lib/mail/channel';
import { mailProblem } from '@/lib/mail/status';
import { inviteTenantAction } from '../actions';
import styles from '../tenants.module.css';

const BADGES = {
  none: { tone: 'neutral', label: 'No login' },
  invited: { tone: 'info', label: 'Invited' },
  expired: { tone: 'warning', label: 'Invite expired' },
  active: { tone: 'success', label: 'Active' },
} as const;

/** What a tenant signs in with, and the one step that gets them there. */
export function LoginCard({
  tenantId,
  name,
  login,
  mode,
  editHref,
}: {
  tenantId: string;
  name: string;
  login: TenantLogin;
  /** Whether emails go out, are only kept in a sandbox, or are not set up. */
  mode: MailChannel['mode'];
  /** Where the email on file is changed. */
  editHref: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const [asking, setAsking] = useState(false);
  const [message, setMessage] = useState('');
  const [pending, start] = useTransition();
  const { state, email, contact, taken, mail, expired } = login;
  const active = state === 'active';
  const badge = BADGES[state === 'invited' && expired ? 'expired' : state];
  // Their email on file is not the one they sign in with any more.
  const moved = active && contact && contact.toLowerCase() !== email?.trim().toLowerCase();

  const invite = (move: boolean) =>
    start(async () => {
      setMessage('');
      try {
        const { mail: sent, message: refused } = await inviteTenantAction(tenantId, move);
        const problem = sent && mailProblem(sent, name);
        if (!sent) setMessage(refused ?? 'The invite could not be sent.');
        else if (problem) toast.error(problem);
        else toast.success(sent.state === 'kept' ? 'Sandbox email ready to view' : 'Invite sent');
        router.refresh();
      } catch {
        setMessage('The invite could not be sent. Try again.');
      } finally {
        setAsking(false);
      }
    });

  const action = () => {
    if (active && !moved) return null;
    if (!contact || taken)
      return (
        <Button href={editHref} variant="secondary" size="sm">
          {contact ? 'Change email' : 'Add email'}
        </Button>
      );
    if (mode === 'off')
      return (
        <Button href="/integrations#payment-reminders" variant="secondary" size="sm">
          Set up email
        </Button>
      );
    return (
      <Button
        type="button"
        variant={state === 'none' || expired ? 'primary' : 'secondary'}
        size="sm"
        disabled={pending}
        onClick={() => (moved ? setAsking(true) : invite(false))}
      >
        {pending
          ? 'Sending…'
          : moved
            ? `Invite ${contact}`
            : state === 'invited'
              ? 'Send again'
              : 'Send invite'}
      </Button>
    );
  };

  return (
    <Card id="login" className={cx(styles.pad, styles.login)}>
      <div className={styles.sectionHead}>
        <h2>Login</h2>
        <Badge tone={badge.tone}>{badge.label}</Badge>
      </div>
      <p className={styles.loginLine}>
        <span>{(active ? email : contact) ?? 'No email on file'}</span>
        {mail && <MailNote mail={mail} name={name} />}
      </p>
      {taken && contact && (!active || moved) && (
        <p className={styles.muted}>
          Someone else signs in with {active ? contact : 'this email'}.
        </p>
      )}
      {mode === 'off' && contact && !taken && (!active || moved) && (
        <p className={styles.muted}>Email isn’t set up.</p>
      )}
      {action()}
      {message && (
        <p className={styles.dangerText} role="alert">
          {message}
        </p>
      )}
      {moved && (
        <ConfirmDialog
          open={asking}
          onClose={() => setAsking(false)}
          title={`Invite ${contact}?`}
          description={`${email} stops working. ${name} chooses a new password.`}
          confirmLabel={pending ? 'Sending…' : 'Send invite'}
          tone="primary"
          pending={pending}
          onConfirm={() => invite(true)}
        />
      )}
    </Card>
  );
}
