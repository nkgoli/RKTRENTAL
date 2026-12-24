'use client';

import Link from 'next/link';
import { useOptimistic, useState, useTransition } from 'react';
import { setNoticeAction } from '@/app/(manager)/notifications/automatic/actions';
import type { Hue } from '@/components/art/hues';
import { LocalTime } from '@/components/lease-document/LocalTime';
import { MailNote } from '@/components/mail/MailNote';
import { Icon } from '@/components/shell/Icons';
import type { IconName } from '@/components/shell/nav';
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  Dialog,
  Switch,
  Table,
  useToast,
} from '@/components/ui';
import type { MailChannel } from '@/lib/mail/channel';
import type { SentNotice } from '@/lib/notifications/history';
import { NOTICE_KINDS, NOTICES, type NoticeKind } from '@/lib/notifications/kinds';
import { initials } from '@/lib/properties/format';
import styles from './Automatic.module.css';

const LOOKS: Record<NoticeKind, [icon: IconName, hue: Hue]> = {
  RENT_DUE: ['payments', 'mint'],
  RENT_LATE: ['bell', 'coral'],
  REPAIR_UPDATE: ['maintenance', 'sun'],
  LEASE_RENEWAL: ['leases', 'blue'],
};

const Tile = ({ kind }: { kind: NoticeKind }) => {
  const [icon, hue] = LOOKS[kind];
  return (
    <span className={styles.tile} data-hue={hue} aria-hidden="true">
      <Icon name={icon} />
    </span>
  );
};

/** One switch for each email that can go out by itself, a look at it, and the ones that did. */
export function AutomaticEmails({
  on: saved,
  samples,
  mode,
  problem,
  sent,
}: {
  on: NoticeKind[];
  /** An example of each, as its reader sees it. */
  samples: Record<NoticeKind, string>;
  mode: MailChannel['mode'];
  /** Why nothing can be sent. */
  problem?: string;
  sent: SentNotice[];
}) {
  const toast = useToast();
  const [on, change] = useOptimistic(saved, (kinds, [kind, next]: [NoticeKind, boolean]) =>
    next ? [...kinds, kind] : kinds.filter((other) => other !== kind),
  );
  const [, start] = useTransition();
  const [shown, setShown] = useState<NoticeKind | null>(null);
  const turn = (kind: NoticeKind, next: boolean) =>
    start(async () => {
      change([kind, next]);
      try {
        const { problem: refused } = await setNoticeAction(kind, next);
        if (refused) toast.error(refused);
        else toast.success(`${NOTICES[kind].label} is ${next ? 'on' : 'off'}`);
      } catch {
        toast.error('That was not saved. Try again.');
      }
    });

  return (
    <div className={styles.page}>
      {problem && (
        <Alert tone="warning">
          {problem} <Link href="/integrations#payment-reminders">Set up email</Link>
        </Alert>
      )}
      <Card flush>
        <ul className={styles.kinds} aria-label="Automatic emails">
          {NOTICE_KINDS.map((kind) => {
            const { label, when } = NOTICES[kind];
            const active = on.includes(kind);
            return (
              <li key={kind}>
                <Tile kind={kind} />
                <span className={styles.kind}>
                  <strong>{label}</strong> <span className={styles.dot}>· </span>
                  <span className={styles.when}>{when}</span>
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={`Preview ${label.toLowerCase()}`}
                  onClick={() => setShown(kind)}
                >
                  Preview
                </Button>
                <Switch
                  on={active}
                  label={label}
                  disabled={!active && mode === 'off'}
                  onChange={(next) => turn(kind, next)}
                />
              </li>
            );
          })}
        </ul>
      </Card>

      <section className={styles.history} aria-labelledby="automatic-history">
        <header>
          <h2 id="automatic-history">History</h2>
          {mode === 'sandbox' && <Badge tone="warning">Sandbox · not delivered</Badge>}
        </header>
        <Card flush>
          {sent.length ? (
            <Table mobile="cards" className={styles.table}>
              <thead>
                <tr>
                  <th scope="col">Tenant</th>
                  <th scope="col">Email</th>
                  <th scope="col">Date</th>
                  <th scope="col" className="end">
                    Status
                  </th>
                </tr>
              </thead>
              <tbody>
                {sent.map((email) => (
                  <Row key={email.mail.id} {...email} />
                ))}
              </tbody>
            </Table>
          ) : (
            <p className={styles.empty}>No emails yet</p>
          )}
        </Card>
      </section>

      {shown && (
        <Dialog open size="lg" title={NOTICES[shown].label} onClose={() => setShown(null)}>
          <iframe
            className={styles.sample}
            title={`Example of ${NOTICES[shown].label.toLowerCase()}`}
            srcDoc={samples[shown]}
            sandbox=""
          />
        </Dialog>
      )}
    </div>
  );
}

function Row({ kind, subject, recipient, tenant, mail }: SentNotice) {
  const name = tenant?.name ?? recipient;
  return (
    <tr>
      <th scope="row" data-cell="title">
        <span className={styles.person}>
          <span aria-hidden="true">
            <Avatar initials={initials(name)} />
          </span>
          <span>
            {tenant ? <Link href={`/tenants/${tenant.id}`}>{name}</Link> : name}
            {tenant && <small>{recipient}</small>}
          </span>
        </span>
      </th>
      <td data-cell="sub">
        <span className={styles.subject}>
          <Tile kind={kind} />
          <span>
            {subject}
            {mail.problem && <small>{mail.problem}</small>}
          </span>
        </span>
      </td>
      <td data-cell="sub">
        <span className={styles.date}>
          <LocalTime value={mail.at} />
        </span>
      </td>
      <td data-cell="status" className="end">
        {mail.state === 'kept' ? (
          <MailNote mail={mail} name={name} />
        ) : mail.state === 'sent' ? (
          <Badge tone="success">Sent</Badge>
        ) : mail.state === 'failed' ? (
          <Badge tone="danger">Failed</Badge>
        ) : (
          <Badge tone="warning">Unconfirmed</Badge>
        )}
      </td>
    </tr>
  );
}
