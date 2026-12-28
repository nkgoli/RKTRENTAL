'use client';

import { Alert, ConfirmDialog } from '@/components/ui';
import { useEntry, type Ending, type Remove } from './useEntry';

/** Asks first, and says in the same dialog why something can't be done. */
export function Question({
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
    noun: 'entry',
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
