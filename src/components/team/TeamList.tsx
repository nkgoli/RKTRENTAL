'use client';

import { useState } from 'react';
import { inviteMemberAction } from '@/app/(manager)/team/actions';
import people from '@/app/(manager)/tenants/tenants.module.css';
import { LoginBadge } from '@/components/mail/LoginBadge';
import { MailNote } from '@/components/mail/MailNote';
import { useInvite } from '@/components/mail/useInvite';
import { Avatar, Badge, Button, Card, Table } from '@/components/ui';
import { AREA } from '@/lib/auth/areas';
import type { MailChannel } from '@/lib/mail/channel';
import { callTo } from '@/lib/phone';
import { initials } from '@/lib/properties/format';
import type { TeamRow } from '@/lib/team/service';
import { MemberDialog } from './MemberDialog';
import styles from './team.module.css';

type Mode = MailChannel['mode'];

export function TeamList({
  team,
  mode,
  adding,
}: {
  team: TeamRow[];
  /** Whether emails go out, are only kept in a sandbox, or are not set up. */
  mode: Mode;
  /** Opens the form for somebody new. */
  adding: boolean;
}) {
  const [open, setOpen] = useState<TeamRow | 'new' | null>(adding ? 'new' : null);
  // The page's own button leads to this address while the page is open.
  const [asked, setAsked] = useState(adding);
  if (asked !== adding) {
    setAsked(adding);
    if (adding) setOpen('new');
  }
  return (
    <>
      <Card flush>
        <Table mobile="cards" className={styles.table}>
          <thead>
            <tr>
              <th scope="col">Person</th>
              <th scope="col">Access</th>
              <th scope="col">Login</th>
              <th scope="col" className="end">
                Actions
              </th>
            </tr>
          </thead>
          <tbody>
            {team.map((member) => (
              <Row key={member.id} member={member} mode={mode} onEdit={() => setOpen(member)} />
            ))}
          </tbody>
        </Table>
      </Card>
      {open && (
        <MemberDialog
          key={open === 'new' ? open : open.id}
          member={open === 'new' ? undefined : open}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  );
}

function Row({ member, mode, onEdit }: { member: TeamRow; mode: Mode; onEdit: () => void }) {
  const { id, name, email, phone, access, login, you, fixed } = member;
  const { invite, pending, message } = useInvite(name);
  const send = login.state === 'invited' ? 'Send again' : 'Send invite';
  return (
    <tr>
      <th scope="row" data-cell="title">
        <div className={people.person}>
          <span aria-hidden="true">
            <Avatar initials={initials(name)} />
          </span>
          <span>
            <strong>
              {name}
              {you && ' (you)'}
            </strong>
            <small>{email}</small>
            {phone && (
              <small>
                <a href={callTo(phone)}>{phone}</a>
              </small>
            )}
          </span>
        </div>
      </th>
      <td data-cell="sub">
        <ul className={styles.badges} aria-label={`Access of ${name}`}>
          {access === 'ALL' ? (
            <li>
              <Badge>Everything</Badge>
            </li>
          ) : (
            access.map((area) => (
              <li key={area}>
                <Badge>{AREA[area].name}</Badge>
              </li>
            ))
          )}
        </ul>
      </td>
      <td data-cell="status">
        <div className={styles.login}>
          <LoginBadge login={login} />
          {login.mail && <MailNote mail={login.mail} name={name} />}
        </div>
      </td>
      <td data-cell="actions" className="end">
        {you && (
          // Their own account menu opens what they can change there. A `Link` wouldn't ask it to.
          <a className="btn btn-secondary btn-sm" href="#your-details" aria-label={`Edit ${name}`}>
            Edit
          </a>
        )}
        {!fixed && (
          <div className={styles.actions}>
            {login.state !== 'active' &&
              (mode === 'off' ? (
                <Button href="/integrations#payment-reminders" size="sm">
                  Set up email
                </Button>
              ) : (
                <Button
                  size="sm"
                  disabled={pending}
                  onClick={() => invite(() => inviteMemberAction(id))}
                  aria-label={pending ? undefined : `${send} to ${name}`}
                >
                  {pending ? 'Sending…' : send}
                </Button>
              ))}
            <Button size="sm" onClick={onEdit} aria-label={`Edit ${name}`}>
              Edit
            </Button>
          </div>
        )}
        {message && (
          <p className={people.dangerText} role="alert">
            {message}
          </p>
        )}
      </td>
    </tr>
  );
}
