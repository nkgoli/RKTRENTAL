'use client';

import { useId, type ReactNode, type RefObject } from 'react';
import { Alert, Button, Dialog } from '@/components/ui';

/** A dialog with one form in it, that is saved or left as it was. */
export function SaveDialog({
  verb = 'Save',
  busy = 'Saving…',
  tone = 'primary',
  entry: { form, problems, message, pending },
  save,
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
  tone?: 'primary' | 'danger';
  /** What `useEntry` knows of it. */
  entry: {
    form: RefObject<HTMLFormElement | null>;
    problems: object;
    message: string;
    pending: boolean;
  };
  save: (data: FormData) => void;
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
          <Button type="button" disabled={pending} onClick={close}>
            Cancel
          </Button>
          <Button
            type="submit"
            form={id}
            variant={tone}
            disabled={pending}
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
