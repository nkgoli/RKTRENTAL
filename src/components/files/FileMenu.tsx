'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { SaveDialog } from '@/app/(manager)/leases/SaveDialog';
import { useEntry, type Ending, type Remove } from '@/components/look/useEntry';
import { useMember } from '@/components/shell/member';
import { Alert, ConfirmDialog, Field, Input, RowMenu, Select, useToast } from '@/components/ui';
import { may } from '@/lib/auth/areas';
import type { FileActs, FileEntry } from '@/lib/storage/acts';
import { isFileKind, kindsFor } from '@/lib/storage/kinds';
import type { PlaceGroup } from '@/lib/storage/places';
import { MAX_CAPTION, MAX_NAME } from '@/lib/storage/validation';
import { changeFile, deleteFile, type FileProblems, type SavedFile } from './requests';

/** Why a file that was sent can't be changed or deleted. */
const SENT: Record<NonNullable<FileActs['sentWith']>, string> = {
  lease: 'Part of the lease',
  statement: 'Already sent',
};

type Act = 'leave' | 'edit' | 'delete';

const isPhoto = ({ kind }: Pick<FileEntry, 'kind'>) => kind === 'PHOTO';
/** What a file is called in a list: a photo by what it shows. */
export const fileTitle = (file: Pick<FileEntry, 'kind' | 'caption' | 'name'>): string =>
  (isPhoto(file) && file.caption) || file.name;

/** A file whose row may be about to go. Until it turns up in another group, its list has the focus. */
let expected: string | null = null;
function leaveFocus(id: string) {
  expected = id;
  document.activeElement?.closest<HTMLElement>('[data-files]')?.focus({ preventScroll: true });
}
function takeFocus(id: string, menu: HTMLElement | null) {
  if (expected !== id || !document.activeElement?.hasAttribute('data-files')) return;
  expected = null;
  menu?.focus();
}

/** What can be done about a file by hand. The list it stands in is marked with `data-files`. */
export function FileMenu({ file, className }: { file: FileEntry; className?: string }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState<Act | null>(null);
  const { sentWith, leave } = file.acts;
  const title = fileTitle(file);
  const menu = useRef<HTMLButtonElement>(null);
  useEffect(() => takeFocus(file.id, menu.current), [file.id, file.kind, leave]);
  const close = () => setOpen(null);
  const done = (message: string, goes: boolean) => {
    flushSync(close);
    if (goes) leaveFocus(file.id);
    toast.success(message);
    router.refresh();
  };
  const why = sentWith && <small>{SENT[sentWith]}</small>;
  const dialogs: Record<Act, () => ReactNode> = {
    edit: () => (
      <EditFile
        file={file}
        close={close}
        done={(saved) =>
          done(
            `${isPhoto(file) ? 'Photo' : 'File'} saved`,
            placeOfSaved(saved) !== file.place || saved.kind !== file.kind,
          )
        }
      />
    ),
    leave: () => (
      <Question
        ending={leave === 'back' ? putBack(title) : leaveOut(title)}
        tone="primary"
        run={async () => {
          const answer = await changeFile(file.id, { leftOut: leave === 'out' });
          if ('problems' in answer) return answer;
        }}
        close={close}
        done={(words) => done(words, true)}
      >
        If the lease is out for signature, you’ll need to send it again.
      </Question>
    ),
    delete: () => (
      <Question
        ending={deletion(title)}
        run={() => deleteFile(file.id)}
        close={close}
        done={(words) => done(words, true)}
      >
        This can’t be undone.
      </Question>
    ),
  };
  return (
    <>
      <RowMenu ref={menu} label={`More for ${title}`} closes className={className}>
        {leave && (
          <button type="button" onClick={() => setOpen('leave')}>
            {leave === 'out' ? 'Leave out of the lease' : 'Put back in the lease'}
          </button>
        )}
        <button type="button" disabled={Boolean(sentWith)} onClick={() => setOpen('edit')}>
          Edit {why}
        </button>
        <button
          type="button"
          className={sentWith ? undefined : 'danger'}
          disabled={Boolean(sentWith)}
          onClick={() => setOpen('delete')}
        >
          Delete {why}
        </button>
      </RowMenu>
      {open && createPortal(dialogs[open](), document.body)}
    </>
  );
}

const deletion = (name: string): Ending => ({
  label: 'Delete',
  title: `Delete ${name}?`,
  confirm: 'Delete',
  pending: 'Deleting…',
  done: `${name} deleted`,
  failed: 'The file could not be deleted. Try again.',
});
const leaveOut = (name: string): Ending => ({
  label: 'Leave out',
  title: `Leave ${name} out of the lease?`,
  confirm: 'Leave out',
  pending: 'Leaving out…',
  done: `${name} left out`,
  failed: 'The file could not be left out. Try again.',
});
const putBack = (name: string): Ending => ({
  label: 'Put back',
  title: `Put ${name} back in the lease?`,
  confirm: 'Put back',
  pending: 'Putting back…',
  done: `${name} put back`,
  failed: 'The file could not be put back. Try again.',
});

/** Asks first, and says in the same dialog why something can't be done. */
function Question({
  ending,
  tone,
  run,
  close,
  done,
  children,
}: {
  ending: Ending;
  tone?: 'primary';
  run: Remove;
  close: () => void;
  done: (words: string) => void;
  /** What comes of it. */
  children: string;
}) {
  const { message, pending, remove } = useEntry({
    noun: 'file',
    id: '',
    onSave: async () => ({ saved: true }),
    onSaved: () => {},
    onRemove: run,
    ending,
    onRemoved: () => done(ending.done),
  });
  return (
    <ConfirmDialog
      open
      onClose={() => pending || close()}
      title={ending.title}
      description={children}
      confirmLabel={pending ? ending.pending : ending.confirm}
      tone={tone}
      pending={pending}
      onConfirm={remove}
    >
      {message && <Alert tone="error">{message}</Alert>}
    </ConfirmDialog>
  );
}

const placeOfSaved = ({ leaseId, unitId, propertyId }: SavedFile) =>
  leaseId ? `lease:${leaseId}` : unitId ? `unit:${unitId}` : `property:${propertyId}`;

/** Its name, its type, where it belongs, and what a photo shows. */
function EditFile({
  file,
  close,
  done,
}: {
  file: FileEntry;
  close: () => void;
  done: (file: SavedFile) => void;
}) {
  const { id, name, mimeType, acts } = file;
  const member = useMember();
  const was = {
    name,
    kind: isFileKind(file.kind) ? file.kind : 'OTHER',
    place: file.place,
    caption: file.caption ?? '',
  };
  const [kind, setKind] = useState<string>(was.kind);
  const [place, setPlace] = useState(was.place);
  /** Null when they could not be loaded. */
  const [places, setPlaces] = useState<PlaceGroup[] | null | undefined>();
  // A photo of a repair stays one, where that is.
  const moves = !acts.ofRepair;
  useEffect(() => {
    if (!moves) return;
    let isOpen = true;
    const loaded = (found: PlaceGroup[] | null) => isOpen && setPlaces(found);
    fetch(`/api/files/${encodeURIComponent(id)}/places`)
      .then((answer) => (answer.ok ? answer.json() : Promise.reject(new Error())))
      .then(
        ({ groups }) => loaded(groups),
        () => loaded(null),
      );
    return () => {
      isOpen = false;
    };
  }, [id, moves]);
  // Whoever only cares for how a home looks has photos, and nothing else, to choose from.
  const kinds = moves && may(member, 'LEASING') ? kindsFor(mimeType) : [];
  const noun = isPhoto(file) ? 'photo' : 'file';
  const { save, ...entry } = useEntry<FileProblems, { saved: true; file: SavedFile }>({
    noun,
    id,
    // Only what was changed here: somebody else may have changed the rest meanwhile.
    onSave: (_, data) => {
      const change: Record<string, string> = {};
      for (const [field, before] of Object.entries(was)) {
        const now = data.get(field);
        if (typeof now === 'string' && now !== before) change[field] = now;
      }
      const { place: to, ...rest } = change;
      const [targetType, targetId] = to ? to.split(':') : [];
      return changeFile(id, { ...rest, targetType, targetId });
    },
    onSaved: (_, saved) => done(saved.file),
  });
  const { problems } = entry;
  const failed = places === null ? 'The places could not be loaded. Try again.' : undefined;
  return (
    <SaveDialog title={`Edit ${noun}`} entry={entry} save={save} close={close}>
      <Field label="Name" error={problems.name}>
        <Input name="name" autoComplete="off" maxLength={MAX_NAME} defaultValue={name} required />
      </Field>
      {kinds.length > 1 && (
        <Field label="Type" error={problems.kind}>
          <Select name="kind" value={kind} onChange={({ target }) => setKind(target.value)}>
            {kinds.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
      )}
      {kind === 'PHOTO' && (
        <Field label="Caption" optional error={problems.caption}>
          <Input
            name="caption"
            autoComplete="off"
            maxLength={MAX_CAPTION}
            defaultValue={was.caption}
          />
        </Field>
      )}
      {moves && (
        <Field
          label="Belongs to"
          hint={
            places && place.startsWith('lease:') && !['ID', 'PHOTO'].includes(kind)
              ? 'Visible to the tenant'
              : undefined
          }
          error={problems.target ?? failed}
        >
          <Select
            name="place"
            value={places ? place : ''}
            disabled={!places}
            onChange={({ target }) => setPlace(target.value)}
          >
            {!places && <option value="">{places === null ? '' : 'Loading…'}</option>}
            {places?.map(({ label, places: choices }) => (
              <optgroup key={label} label={label}>
                {choices.map((choice) => (
                  <option key={choice.value} value={choice.value}>
                    {choice.label}
                  </option>
                ))}
              </optgroup>
            ))}
          </Select>
        </Field>
      )}
    </SaveDialog>
  );
}
