'use client';

import { useId, type ReactNode, type RefObject } from 'react';
import { Alert, Button, Dialog } from '@/components/ui';
import styles from './terms.module.css';

/** A dialog with one form in it, that is saved or left as it was. */
export function SaveDialog({
  verb = 'Save',
  busy = 'Saving…',
  waits = false,
  tone = 'primary',
  entry: { form, problems, message, pending },
  save,
  remove,
  close,
  children,
  ...dialog
}: {
  title: string;
  /** Whom or what it is about. */
  eyebrow?: string;
  description?: string;
  size?: 'sm' | 'md' | 'lg';
  /** What its button says, and what it says meanwhile. */
  verb?: string;
  busy?: string;
  /** Something that belongs to it isn't here yet. */
  waits?: boolean;
  tone?: 'primary' | 'danger';
  /** What `useEntry` knows of it. */
  entry: {
    form: RefObject<HTMLFormElement | null>;
    problems: object;
    message: string;
    pending: boolean;
  };
  save: (data: FormData) => void;
  /** Takes it away, where it is there already. */
  remove?: () => void;
  close: () => void;
  children?: ReactNode;
}) {
  const id = useId();
  return (
    <Dialog
      {...dialog}
      open
      onClose={() => pending || close()}
      footer={
        <>
          {remove && (
            <Button variant="danger" className={styles.remove} disabled={pending} onClick={remove}>
              Remove
            </Button>
          )}
          <Button type="button" disabled={pending} onClick={close}>
            Cancel
          </Button>
          <Button
            type="submit"
            form={id}
            variant={tone}
            disabled={pending || waits}
            aria-busy={pending || undefined}
          >
            {pending ? busy : verb}
          </Button>
        </>
      }
    >
      <form
        ref={form}
        id={id}
        className="form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          save(new FormData(event.currentTarget));
        }}
      >
        {message && !Object.values(problems).includes(message) && (
          <Alert tone="error">{message}</Alert>
        )}
        {children}
      </form>
    </Dialog>
  );
}
