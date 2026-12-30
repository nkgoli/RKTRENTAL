'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { SaveDialog } from '@/app/(manager)/leases/SaveDialog';
import { Dots, Field, Textarea, useToast } from '@/components/ui';
import { fullDay } from '@/lib/homes/look';
import {
  MAX_NOTE_LENGTH,
  type About,
  type Note,
  type Noted,
  type NoteProblems,
} from '@/lib/notes/core';
import { Latest } from '../look/Latest';
import look from '../look/look.module.css';
import { useEntry } from '../look/useEntry';
import { WrittenMenu } from '../look/WrittenMenu';
import { addNoteAction, deleteNoteAction, saveNoteAction } from './actions';
import styles from './notes.module.css';

type Its = {
  about: About;
  /** Shows what there is now. Otherwise the page is loaded again. */
  changed?: () => unknown;
};

/** What the team wrote down about something, on its page. */
export function NotesCard({
  about,
  notes,
  heading: Heading = 'h2',
}: {
  about: About;
  notes: Note[];
  /** As the other cards of the page have it. */
  heading?: 'h2' | 'h3';
}) {
  return (
    <section
      className="card"
      id="notes"
      aria-labelledby="notes-heading"
      data-activity
      tabIndex={-1}
    >
      <div className="card-header">
        <Heading id="notes-heading">Notes</Heading>
        <AddNote about={about} className="btn btn-secondary btn-sm" />
      </div>
      {notes.length > 0 && (
        <Latest
          className={styles.notes}
          entries={notes.map((note) => (
            <Line key={note.id} about={about} note={note} />
          ))}
        />
      )}
    </section>
  );
}

/** The latest of them, in a panel beside the homes. */
export function LatestNotes({
  notes,
  noteCount,
  all,
  ...its
}: Its &
  Noted & {
    /** Where the others are. */
    all: string;
  }) {
  return (
    <section className={look.sec} data-activity tabIndex={-1}>
      <div className={look.head}>
        <h2>Notes</h2>
        <AddNote {...its} className={look.text} />
      </div>
      {notes.length > 0 && (
        <ol className={styles.latest}>
          {notes.map((note) => (
            <Line key={note.id} {...its} note={note} />
          ))}
        </ol>
      )}
      {noteCount > notes.length && (
        <div className={look.line}>
          <a className={look.text} href={all}>
            {`All ${noteCount} notes`}
          </a>
        </div>
      )}
    </section>
  );
}

const Line = ({ note, ...its }: Its & { note: Note }) => (
  <li>
    <div>
      <p>{note.text}</p>
      <small>
        <Dots items={[fullDay(note.on), note.by, note.edited && 'Edited']} />
      </small>
    </div>
    <NoteMenu {...its} note={note} className={styles.menu} />
  </li>
);

/** Beside a note: puts it right, or deletes it. */
export const NoteMenu = ({
  about,
  note: { id, text },
  changed,
  className,
}: Its & { note: Pick<Note, 'id' | 'text'>; className?: string }) => (
  <WrittenMenu
    noun="note"
    field="body"
    text={text}
    save={(data) => saveNoteAction(about, id, data)}
    remove={() => deleteNoteAction(about, id)}
    changed={changed}
    className={className}
  />
);

/** Writes something down about it. */
export function AddNote({
  className,
  children,
  ...its
}: Its & { className: string; children?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className={className}
        aria-label={children ? undefined : 'Add note'}
        onClick={() => setOpen(true)}
      >
        {children ?? 'Add'}
      </button>
      {open && createPortal(<NewNote {...its} close={() => setOpen(false)} />, document.body)}
    </>
  );
}

function NewNote({ about, changed, close }: Its & { close: () => void }) {
  const router = useRouter();
  const toast = useToast();
  const { save, ...entry } = useEntry<NoteProblems>({
    noun: 'note',
    id: null,
    onSave: (_, data) => addNoteAction(about, data),
    onSaved: () => {
      flushSync(close);
      toast.success('Note added');
      if (changed) return changed();
      router.refresh();
    },
  });
  return (
    <SaveDialog title="Add note" entry={entry} save={save} close={close}>
      <Field label="Note" hint="Only your team sees this." error={entry.problems.body}>
        <Textarea name="body" rows={5} maxLength={MAX_NOTE_LENGTH} required />
      </Field>
    </SaveDialog>
  );
}
