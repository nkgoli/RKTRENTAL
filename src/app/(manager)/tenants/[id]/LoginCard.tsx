'use client';

import { useState } from 'react';
import { Ask } from '@/app/(manager)/leases/Ask';
import { LoginBadge } from '@/components/mail/LoginBadge';
import { MailNote } from '@/components/mail/MailNote';
import { useInvite } from '@/components/mail/useInvite';
import { Button, Card, ConfirmDialog } from '@/components/ui';
import type { TenantLogin } from '@/lib/auth/accounts';
import { firstName } from '@/lib/homes/look';
import type { MailChannel } from '@/lib/mail/channel';
import { inviteTenantAction, turnOffLoginAction } from '../actions';
import styles from '../tenants.module.css';

/** What becomes of a lease that was sent to somebody whose login changes. */
export const SIGN_AGAIN = 'The lease that waits for signatures has to be sent again.';

/** What a tenant signs in with, the one step that gets them there, and the way back. */
export function LoginCard({
  tenantId,
  name,
  login,
  mode,
  setUp,
  paying,
  editHref,
}: {
  tenantId: string;
  name: string;
  login: TenantLogin;
  /** Whether emails go out, are only kept in a sandbox, or are not set up. */
  mode: MailChannel['mode'];
  /** They may set emails up themselves. */
  setUp: boolean;
  /** Their rent pays itself, as far as whoever looks may know that. */
  paying: boolean;
  /** Where the email on file is changed. */
  editHref: string;
}) {
  const [asking, setAsking] = useState(false);
  const { invite: send, pending, message } = useInvite(name);
  const { state, email, contact, taken, mail, expired } = login;
  const active = state === 'active';
  // Their email on file is not the one they sign in with any more.
  const moved = active && contact && contact.toLowerCase() !== email?.trim().toLowerCase();

  const invite = (move: boolean) =>
    send(
      () => inviteTenantAction(tenantId, move),
      () => setAsking(false),
    );

  const inviting = () => {
    if (active && !moved) return null;
    if (!contact || taken)
      return (
        <Button href={editHref} variant="secondary" size="sm">
          {contact ? 'Change email' : 'Add email'}
        </Button>
      );
    if (mode === 'off')
      return (
        setUp && (
          <Button href="/integrations#payment-reminders" variant="secondary" size="sm">
            Set up email
          </Button>
        )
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

  const who = firstName(name);
  const first = inviting();
  const ending = active
    ? {
        label: 'Turn off login',
        title: `Turn off ${who}’s login?`,
        done: 'Login turned off',
        description: `${who} is signed out and can’t sign in any more.${paying ? ' Autopay stops too.' : ''}`,
      }
    : {
        label: 'Withdraw invite',
        title: `Withdraw ${who}’s invite?`,
        done: 'Invite withdrawn',
        description: 'The link in the email stops working.',
      };
  const off = state !== 'none' && (
    <Ask
      {...ending}
      description={`${ending.description}${login.signing ? ` ${SIGN_AGAIN}` : ''}`}
      run={() => turnOffLoginAction(tenantId)}
      failed="That did not work. Try again."
      // The button is about to go.
      onDone={() => document.getElementById('login')?.focus({ preventScroll: true })}
      variant="secondary"
    />
  );

  return (
    <Card id="login" className={styles.login} tabIndex={-1}>
      <div className="card-header">
        <h2>Login</h2>
        <LoginBadge login={login} />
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
      {(first || off) && (
        <div className={styles.loginActions}>
          {first}
          {off}
        </div>
      )}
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
