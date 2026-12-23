'use client';

import { useRouter } from 'next/navigation';
import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  useTransition,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { Alert, Button, ConfirmDialog, Dialog, Field, Select, useToast } from '@/components/ui';
import type { ToastInput } from '@/components/ui/Toast';
import styles from './entry.module.css';

const never = () => () => {};

/** The address without its request for this form, if it has one. */
function withoutRequest(request: string): string | null {
  const { pathname, searchParams, hash } = new URL(window.location.href);
  if (!searchParams.has(request)) return null;
  searchParams.delete(request);
  return `${pathname}${searchParams.size ? `?${searchParams}` : ''}${hash}`;
}

/** Adds an entry to the books, puts it right or removes it. Rendered only while it is open. */
export function EntryDialog<Problems extends object>({
  noun,
  id,
  request,
  removing,
  onSave,
  onRemove,
  afterwards,
  onClose,
  children,
}: {
  /** What it is, in lower case: "mortgage". */
  noun: string;
  /** Null for a new one. */
  id: string | null;
  /** What a link has in its address to open this form: "mortgage" in `?mortgage=new`. */
  request: string;
  /** Said before it is removed. */
  removing?: string;
  onSave: (
    id: string | null,
    data: FormData,
  ) => Promise<{ saved: true } | { problems: Problems; message?: string }>;
  onRemove: (id: string) => Promise<void>;
  /** A way to what was saved, when it can't be seen from here. */
  afterwards?: (data: FormData) => ToastInput['action'];
  onClose: () => void;
  children: (problems: Partial<Problems>) => ReactNode;
}) {
  const formId = useId();
  const form = useRef<HTMLFormElement>(null);
  const router = useRouter();
  const toast = useToast();
  const [problems, setProblems] = useState<Partial<Problems>>({});
  const [message, setMessage] = useState('');
  const [asking, setAsking] = useState(false);
  const [pending, start] = useTransition();
  const inBrowser = useSyncExternalStore(
    never,
    () => true,
    () => false,
  );
  const Noun = noun[0].toUpperCase() + noun.slice(1);

  useEffect(() => {
    form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [problems]);

  // Either way the address stops asking for the form, so that reloading does not open it again.
  const close = () => {
    const address = withoutRequest(request);
    if (address) window.history.replaceState(null, '', address);
    onClose();
  };
  const done = (result: string, action?: ToastInput['action']) => {
    onClose();
    // With a way to follow it stays a little longer.
    toast.push({ message: result, tone: 'success', action, duration: action && 10_000 });
    // By the router here: a refresh right after replaceState never reaches the page.
    const address = withoutRequest(request);
    if (address) router.replace(address, { scroll: false });
    router.refresh();
  };
  const save = (data: FormData) =>
    start(async () => {
      setMessage('');
      try {
        const saved = await onSave(id, data);
        if (!('problems' in saved))
          return done(`${Noun} ${id ? 'saved' : 'added'}`, afterwards?.(data));
        setProblems(saved.problems);
        setMessage(saved.message ?? '');
      } catch {
        setMessage(`The ${noun} could not be saved. Try again.`);
      }
    });
  const remove = () =>
    start(async () => {
      setMessage('');
      try {
        await onRemove(id!);
        return done(`${Noun} removed`);
      } catch {
        setMessage(`The ${noun} could not be removed. Try again.`);
      }
      setAsking(false);
    });

  if (!inBrowser) return null;
  return createPortal(
    <>
      <Dialog
        open
        onClose={close}
        title={`${id ? 'Edit' : 'Add'} ${noun}`}
        footer={
          <>
            {id && (
              <Button
                variant="danger"
                className={styles.remove}
                disabled={pending}
                onClick={() => setAsking(true)}
              >
                Remove
              </Button>
            )}
            <Button onClick={close}>Cancel</Button>
            <Button type="submit" form={formId} variant="primary" disabled={pending}>
              {pending ? 'Saving…' : id ? 'Save' : `Add ${noun}`}
            </Button>
          </>
        }
      >
        <form
          id={formId}
          ref={form}
          className="form"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            save(new FormData(event.currentTarget));
          }}
        >
          {message && <Alert tone="error">{message}</Alert>}
          {children(problems)}
        </form>
      </Dialog>
      {id && (
        <ConfirmDialog
          open={asking}
          onClose={() => setAsking(false)}
          title={`Remove this ${noun}?`}
          description={removing}
          confirmLabel={pending ? 'Removing…' : 'Remove'}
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
  error,
}: {
  properties: EntryProperty[];
  chosen?: string;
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
      <Select name="propertyId" defaultValue={chosen} required>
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
