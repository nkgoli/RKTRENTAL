'use client';

import { useRouter } from 'next/navigation';
import { useId, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Alert, Button, ConfirmDialog, Dialog, Field, Select, useToast } from '@/components/ui';
import type { ToastInput } from '@/components/ui/Toast';
import { useEntry, type Ending, type Remove, type SaveEntry } from '../look/useEntry';
import styles from './entry.module.css';

const never = () => () => {};

/** The address without its request for this form, if it has one. */
function withoutRequest(request: string): string | null {
  const { pathname, searchParams, hash } = new URL(window.location.href);
  if (!searchParams.has(request)) return null;
  searchParams.delete(request);
  return `${pathname}${searchParams.size ? `?${searchParams}` : ''}${hash}`;
}

/** Adds an entry, puts it right or removes it. Rendered only while it is open. */
export function EntryDialog<
  Problems extends object,
  Saved extends { saved: true } = { saved: true },
>({
  noun,
  adding = { verb: 'Add', done: 'added' },
  id,
  request,
  removing,
  ending,
  onSave,
  onRemove,
  afterwards,
  tell,
  leave,
  size,
  verb,
  onChange,
  onClose,
  children,
}: {
  /** What it is, in lower case: "mortgage". */
  noun: string;
  /** What is done with a new one, when it isn't added. */
  adding?: { verb: string; done: string; title?: string };
  /** Null for a new one. */
  id: string | null;
  /** What a link has in its address to open this form: "mortgage" in `?mortgage=new`. */
  request?: string;
  /** Said before it is removed. */
  removing?: string;
  ending?: Ending;
  onSave: SaveEntry<Problems, Saved>;
  /** Left out for one that has to stay. */
  onRemove?: Remove;
  /** A way to what was saved, when it can't be seen from here. */
  afterwards?: (data: FormData) => ToastInput['action'];
  /** What to say when there is more to it than that it was saved. */
  tell?: (saved: Saved) => ToastInput | null;
  /** Loads another page, which says so itself. Without it this one shows what is new. */
  leave?: (done: 'saved' | 'removed') => void;
  size?: 'sm' | 'md';
  /** What its button says, where that isn't that it is saved. */
  verb?: string;
  /** Anything in the form was changed. */
  onChange?: () => void;
  onClose: () => void;
  children: (problems: Partial<Problems>) => ReactNode;
}) {
  const formId = useId();
  const router = useRouter();
  const toast = useToast();
  const inBrowser = useSyncExternalStore(
    never,
    () => true,
    () => false,
  );
  const Noun = noun[0].toUpperCase() + noun.slice(1);

  // Either way the address stops asking for the form, so that reloading does not open it again.
  const close = () => {
    const address = request && withoutRequest(request);
    if (address) window.history.replaceState(null, '', address);
    onClose();
  };
  const done = (result: string, action?: ToastInput['action'], more?: ToastInput | null) => {
    onClose();
    // With a way to follow it stays a little longer.
    const said = { message: result, tone: 'success', action, duration: action && 10_000 } as const;
    toast.push(more ?? said);
    // By the router here: a refresh right after replaceState never reaches the page.
    const address = request && withoutRequest(request);
    if (address) router.replace(address, { scroll: false });
    router.refresh();
  };
  const { form, problems, message, pending, words, asking, setAsking, save, remove } = useEntry({
    noun,
    id,
    onSave,
    onRemove,
    ending,
    onSaved: (data, saved) =>
      leave
        ? leave('saved')
        : done(`${Noun} ${id ? 'saved' : adding.done}`, afterwards?.(data), tell?.(saved)),
    onRemoved: (words) => (leave ? leave('removed') : done(words.done)),
  });

  if (!inBrowser) return null;
  return createPortal(
    <>
      <Dialog
        open
        onClose={close}
        title={(!id && adding.title) || `${id ? 'Edit' : adding.verb} ${noun}`}
        size={size}
        footer={
          <>
            {id && onRemove && (
              <Button
                variant="danger"
                className={styles.remove}
                disabled={pending}
                onClick={() => setAsking(true)}
              >
                {words.label}
              </Button>
            )}
            <Button onClick={close}>Cancel</Button>
            <Button type="submit" form={formId} variant="primary" disabled={pending}>
              {pending ? 'Saving…' : (verb ?? (id ? 'Save' : `${adding.verb} ${noun}`))}
            </Button>
          </>
        }
      >
        <form
          id={formId}
          ref={form}
          className="form"
          noValidate
          onChange={onChange}
          onSubmit={(event) => {
            event.preventDefault();
            save(new FormData(event.currentTarget));
          }}
        >
          {message && <Alert tone="error">{message}</Alert>}
          {children(problems)}
        </form>
      </Dialog>
      {id && onRemove && (
        <ConfirmDialog
          open={asking}
          onClose={() => setAsking(false)}
          title={words.title}
          description={removing}
          confirmLabel={pending ? words.pending : words.confirm}
          pending={pending}
          onConfirm={remove}
        />
      )}
    </>,
    document.body,
  );
}

export type EntryProperty = { id: string; name: string };

/** The property an entry is for. With a single one there is nothing to choose. */
export function PropertyField({
  properties,
  chosen = '',
  onChoose,
  error,
}: {
  properties: EntryProperty[];
  chosen?: string;
  onChoose?: (id: string) => void;
  error?: string;
}) {
  if (properties.length === 1)
    return (
      <p className={styles.property}>
        {properties[0].name}
        <input type="hidden" name="propertyId" value={properties[0].id} />
      </p>
    );
  return (
    <Field label="Property" error={error}>
      <Select
        name="propertyId"
        defaultValue={chosen}
        onChange={(event) => onChoose?.(event.target.value)}
        required
      >
        <option value="" disabled>
          Choose a property
        </option>
        {properties.map(({ id, name }) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </Select>
    </Field>
  );
}
