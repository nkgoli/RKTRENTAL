'use client';

import { WrittenMenu } from '@/components/look/WrittenMenu';
import { deleteNoteAction, saveNoteAction } from '../actions';
import styles from '../tenants.module.css';

/** Beside a note: puts it right, or deletes it. */
export const NoteMenu = ({
  tenantId,
  id,
  text,
}: {
  tenantId: string;
  id: string;
  text: string;
}) => (
  <WrittenMenu
    noun="note"
    field="body"
    text={text}
    save={(data) => saveNoteAction(tenantId, id, data)}
    remove={() => deleteNoteAction(tenantId, id)}
    className={styles.noteMenu}
  />
);
