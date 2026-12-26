'use client';

import { useEffect, useState } from 'react';
import { firstName } from '@/lib/homes/look';
import { listText } from '@/lib/lease-create/format';
import { inboxPath, membersFrom, type Inbox } from '@/lib/messages/core';
import { useAddress } from '../look/address';
import look from '../look/look.module.css';
import { cx } from '../ui/cx';
import { Composer } from './Composer';
import { Conversation } from './Conversation';
import styles from './messages.module.css';
import { isEmpty, useDrafts } from './sending';
import { useMessages } from './useMessages';

const ADDRESS = ['with', 'ask'] as const;

/** What a tenant and whoever manages their home write to each other: with whom they live, or alone. */
export function TenantMessages({
  inbox,
  manager,
  formKey,
  text = '',
}: {
  inbox: Inbox;
  /** Who reads it. */
  manager: string;
  formKey: string;
  /** Written already, for whoever came to ask something. */
  text?: string;
}) {
  const { values, show } = useAddress(ADDRESS);
  const [first] = useState(inbox.thread!.members);
  const asked = membersFrom(values.with);
  const members = inbox.rows.some((row) => row.members === asked) ? asked : first;
  const messages = useMessages(inbox, { members });
  const drafts = useDrafts();
  const { change } = drafts;
  // It doesn't take the place of what somebody has begun before the page's script was there.
  useEffect(() => {
    if (text) change(first, (draft) => (isEmpty(draft) ? { ...draft, text } : draft));
  }, [text, first, change]);
  // Once it is in the box it isn't put there again.
  useEffect(() => {
    if (values.ask) show({ ask: '' });
  }, [values.ask, show]);
  const thread = messages.threads[members];
  // Each keeps its place, whichever was written in last.
  const rows = [...messages.rows].sort(
    (a, b) => b.names.length - a.names.length || (a.members < b.members ? -1 : 1),
  );
  return (
    <div className={styles.tenant}>
      {rows.length > 1 && (
        <nav className={styles.with} aria-label="Conversations">
          <div className={look.seg}>
            {rows.map(({ members: other, names, unread }) => (
              <a
                key={other}
                href={inboxPath('TENANT', other)}
                aria-current={other === members ? 'page' : undefined}
                data-unread={(unread && other !== members) || undefined}
                onClick={(event) => {
                  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                  event.preventDefault();
                  show({ with: other });
                }}
              >
                <span>
                  {names.length ? `You and ${listText(names.map(firstName))}` : 'Only you'}
                  {unread && other !== members && <span className="sr-only"> (unread)</span>}
                </span>
              </a>
            ))}
          </div>
        </nav>
      )}
      {thread ? (
        <Conversation
          key={members}
          thread={thread}
          side="TENANT"
          messages={messages}
          drafts={drafts}
        />
      ) : (
        <div className={cx(styles.log, styles.waits)} role="status">
          <span className="sr-only">Loading…</span>
          <div className={look.wait} />
        </div>
      )}
      <Composer
        key={`write ${members}`}
        to={{ with: members }}
        name={`Message ${manager}`}
        formKey={formKey}
        drafts={drafts}
        place={members}
        send={() => {
          messages.send(members, drafts.draft(members));
          drafts.clear(members);
        }}
      />
    </div>
  );
}
