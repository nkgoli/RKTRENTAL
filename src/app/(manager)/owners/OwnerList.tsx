'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { HomeArt, homeKind } from '@/components/art/HomeArt';
import { LoginBadge } from '@/components/mail/LoginBadge';
import { MailNote } from '@/components/mail/MailNote';
import { useInvite } from '@/components/mail/useInvite';
import { ownersMatching } from '@/components/owners/ChooseOwner';
import { OwnerDialog } from '@/components/owners/OwnerDialog';
import { Icon } from '@/components/shell/Icons';
import { Avatar, Badge, Button, Card, SearchInput, Table, useToast } from '@/components/ui';
import type { MailChannel } from '@/lib/mail/channel';
import type { OwnerRow } from '@/lib/owners/service';
import { initials } from '@/lib/properties/format';
import people from '../tenants/tenants.module.css';
import { inviteOwnerAction } from './actions';
import styles from './owners.module.css';

/** More than this and the list needs a search. */
const MANY = 8;
/** Homes shown before the rest are only counted. */
const SHOWN = 3;

export function OwnerList({
  owners,
  mode,
  adding,
  viewerId,
}: {
  owners: OwnerRow[];
  /** Whether emails go out, are only kept in a sandbox, or are not set up. */
  mode: MailChannel['mode'];
  /** Opens the form for a new owner. */
  adding: boolean;
  viewerId: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const [editing, setEditing] = useState<OwnerRow | null>(null);
  const [query, setQuery] = useState('');
  const searchable = owners.length > MANY;
  // Once the search is gone, nothing it hid can stay hidden.
  const found = searchable ? ownersMatching(owners, query) : owners;
  const close = () => {
    setEditing(null);
    if (adding) router.replace('/owners', { scroll: false });
  };
  const done = (message: string) => {
    toast.success(message);
    close();
    router.refresh();
  };

  return (
    <>
      {searchable && (
        <div className={styles.search}>
          <SearchInput
            placeholder="Search owners"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
      )}
      <Card flush>
        {found.length ? (
          <Table mobile="cards" className={styles.table}>
            <thead>
              <tr>
                <th scope="col">Owner</th>
                <th scope="col">Properties</th>
                <th scope="col">Login</th>
                <th scope="col" className="end">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody>
              {found.map((owner) => (
                <Row
                  key={owner.id}
                  owner={owner}
                  you={owner.id === viewerId}
                  mode={mode}
                  onEdit={() => setEditing(owner)}
                />
              ))}
            </tbody>
          </Table>
        ) : (
          <div className={people.empty}>
            <Icon name="tenants" />
            <h3>{owners.length ? 'No matches' : 'No owners yet'}</h3>
            {!owners.length && (
              <Button href="/owners?add=1" variant="secondary">
                Add owner
              </Button>
            )}
          </div>
        )}
      </Card>
      {(adding || editing) && (
        <OwnerDialog
          key={editing?.id ?? 'new'}
          owner={editing ? { ...editing, active: editing.login.state === 'active' } : undefined}
          onClose={close}
          onSaved={() => done(editing ? 'Owner saved' : 'Owner added')}
          onRemoved={() => done('Owner removed')}
        />
      )}
    </>
  );
}

function Row({
  owner,
  you,
  mode,
  onEdit,
}: {
  owner: OwnerRow;
  you: boolean;
  mode: MailChannel['mode'];
  onEdit: () => void;
}) {
  const { invite, pending, message } = useInvite(owner.name);
  const { name, email, phone, manager, properties, login } = owner;
  const more = properties.slice(SHOWN);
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
                <a href={`tel:${phone.replace(/[^\d+]/g, '')}`}>{phone}</a>
              </small>
            )}
          </span>
        </div>
      </th>
      <td data-cell={properties.length ? 'sub' : 'hide'}>
        {properties.length ? (
          <ul className={styles.homes} aria-label={`Properties of ${name}`}>
            {properties.slice(0, SHOWN).map((home) => (
              <li key={home.id}>
                <Link href={`/properties/${home.id}`}>
                  <HomeArt seed={home.id} kind={homeKind(home.units)} />
                  {home.name}
                </Link>
              </li>
            ))}
            {more.length > 0 && (
              <li title={more.map((home) => home.name).join(', ')}>+{more.length} more</li>
            )}
          </ul>
        ) : (
          <span className={people.muted}>None</span>
        )}
      </td>
      <td data-cell="status">
        <div className={styles.login}>
          {manager ? <Badge>Manager</Badge> : <LoginBadge login={login} />}
          {!manager && login.mail && <MailNote mail={login.mail} name={name} />}
        </div>
      </td>
      <td data-cell="actions" className="end">
        {!manager && (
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
                  onClick={() => invite(() => inviteOwnerAction(owner.id))}
                  aria-label={
                    pending
                      ? undefined
                      : `${login.state === 'invited' ? 'Send again' : 'Send invite'} to ${name}`
                  }
                >
                  {pending ? 'Sending…' : login.state === 'invited' ? 'Send again' : 'Send invite'}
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
