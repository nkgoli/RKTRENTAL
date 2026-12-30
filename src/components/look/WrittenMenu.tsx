'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { SaveDialog } from '@/app/(manager)/leases/SaveDialog';
import { Field, RowMenu, Textarea, useToast } from '@/components/ui';
import { Question } from './Question';
import { useEntry, type Remove, type SaveEntry } from './useEntry';

/** What is wrong with it, by the name its field has. */
type Problems = Partial<Record<string, string>>;
type Written = {
  noun: 'comment' | 'note';
  /** What its field is called in the form. */
  field: string;
  text: string;
  save: (data: FormData) => ReturnType<SaveEntry<Problems>>;
};

const capital = (noun: string) => `${noun[0].toUpperCase()}${noun.slice(1)}`;

/** The first words of it, to tell one from another. */
export function beginning(text: string): string {
  const words = text.replace(/\s+/g, ' ');
  return words.length > 40 ? `${words.slice(0, 40).trimEnd()}…` : words;
}

/**
 * Puts right or deletes what somebody wrote, from the dots beside it. It stands in a `data-activity`,
 * which has the keyboard once its line is gone.
 */
export function WrittenMenu({
  remove,
  changed,
  className,
  ...written
}: Written & {
  remove: Remove;
  /** Shows what there is now. Otherwise the page is loaded again. */
  changed?: () => unknown;
  className?: string;
}) {
  const { noun, text } = written;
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
    if (changed) changed();
    else router.refresh();
  };
  return (
    <>
      <RowMenu label={`More for “${beginning(text)}”`} closes className={className}>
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
            <EditText {...written} close={close} done={() => done(`${capital(noun)} saved`)} />
          ) : (
            <Question
              ending={{
                label: 'Delete',
                title: `Delete this ${noun}?`,
                confirm: 'Delete',
                pending: 'Deleting…',
                done: `${capital(noun)} deleted`,
                failed: `The ${noun} could not be deleted. Try again.`,
              }}
              run={remove}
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

function EditText({
  noun,
  field,
  text,
  save: onSave,
  close,
  done,
}: Written & { close: () => void; done: () => void }) {
  const { save, ...entry } = useEntry<Problems>({
    noun,
    id: '',
    onSave: (_, data) => onSave(data),
    onSaved: done,
  });
  return (
    <SaveDialog title={`Edit ${noun}`} entry={entry} save={save} close={close}>
      <Field label={capital(noun)} error={entry.problems[field]}>
        <Textarea name={field} rows={5} maxLength={2000} defaultValue={text} required />
      </Field>
    </SaveDialog>
  );
}
