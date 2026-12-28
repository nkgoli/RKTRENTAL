'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { SaveDialog } from '@/app/(manager)/leases/SaveDialog';
import { deleteCommentAction, saveCommentAction } from '@/app/(manager)/maintenance/actions';
import { LocalTime } from '@/components/lease-document/LocalTime';
import { Question } from '@/components/look/Question';
import { useEntry, type Ending } from '@/components/look/useEntry';
import { Field, RowMenu, Textarea, useToast } from '@/components/ui';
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
            {entry.correctable && <CommentMenu id={entry.id} text={entry.body ?? ''} />}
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

const deletion: Ending = {
  label: 'Delete',
  title: 'Delete this comment?',
  confirm: 'Delete',
  pending: 'Deleting…',
  done: 'Comment deleted',
  failed: 'The comment could not be deleted. Try again.',
};

/** The first words of it, to tell one from another. */
function beginning(text: string): string {
  const words = text.replace(/\s+/g, ' ');
  return words.length > 40 ? `${words.slice(0, 40).trimEnd()}…` : words;
}

function CommentMenu({ id, text }: { id: string; text: string }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState<'edit' | 'delete' | null>(null);
  const close = () => setOpen(null);
  const done = (message: string) => {
    flushSync(close);
    // Its line is about to go.
    if (open === 'delete')
      document.activeElement
        ?.closest<HTMLElement>('[data-activity]')
        ?.focus({ preventScroll: true });
    toast.success(message);
    router.refresh();
  };
  return (
    <>
      <RowMenu label={`More for “${beginning(text)}”`} closes className={styles.commentMenu}>
        <button type="button" onClick={() => setOpen('edit')}>
          Edit
        </button>
        <button type="button" className="danger" onClick={() => setOpen('delete')}>
          Delete
        </button>
      </RowMenu>
      {open &&
        createPortal(
          open === 'edit' ? (
            <EditComment id={id} text={text} close={close} done={() => done('Comment saved')} />
          ) : (
            <Question
              ending={deletion}
              run={() => deleteCommentAction(id)}
              close={close}
              done={done}
            >
              This can’t be undone.
            </Question>
          ),
          document.body,
        )}
    </>
  );
}

function EditComment({
  id,
  text,
  close,
  done,
}: {
  id: string;
  text: string;
  close: () => void;
  done: () => void;
}) {
  const { save, ...entry } = useEntry<{ comment?: string }>({
    noun: 'comment',
    id,
    onSave: (_, data) => saveCommentAction(id, data),
    onSaved: done,
  });
  return (
    <SaveDialog title="Edit comment" entry={entry} save={save} close={close}>
      <Field label="Comment" error={entry.problems.comment}>
        <Textarea name="comment" rows={5} maxLength={2000} defaultValue={text} required />
      </Field>
    </SaveDialog>
  );
}
