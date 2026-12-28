'use client';

import { useState } from 'react';
import { deleteCommentAction, saveCommentAction } from '@/app/(manager)/maintenance/actions';
import { LocalTime } from '@/components/lease-document/LocalTime';
import { WrittenMenu } from '@/components/look/WrittenMenu';
import type { ActivityEntry } from './editor-view';
import styles from './editor.module.css';

const SHOWN = 8;

/** What has happened to a repair, and what was written on it, the latest first. */
export function RepairActivity({ entries }: { entries: ActivityEntry[] }) {
  const [all, setAll] = useState(false);
  if (!entries.length) return <p className={styles.fieldHint}>No activity yet.</p>;
  return (
    <>
      <ol className={styles.timeline} data-activity tabIndex={-1}>
        {(all ? entries : entries.slice(0, SHOWN)).map((entry) => (
          <li key={entry.id}>
            <div className={styles.event}>
              <div className={styles.eventHeading}>
                <strong>{entry.title}</strong>
                <span>
                  <LocalTime value={entry.createdAt} />
                  {entry.edited && ' · Edited'}
                </span>
              </div>
              {entry.author && <p className={styles.eventAuthor}>{entry.author}</p>}
              {entry.comment && entry.body && <p className={styles.commentBody}>{entry.body}</p>}
            </div>
            {entry.correctable && (
              <WrittenMenu
                noun="comment"
                field="comment"
                text={entry.body ?? ''}
                save={(data) => saveCommentAction(entry.id, data)}
                remove={() => deleteCommentAction(entry.id)}
                className={styles.commentMenu}
              />
            )}
          </li>
        ))}
      </ol>
      {entries.length > SHOWN && (
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAll(!all)}>
          {all ? 'Show recent activity' : `Show all ${entries.length} updates`}
        </button>
      )}
    </>
  );
}
