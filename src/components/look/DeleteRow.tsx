'use client';

import { useState, useTransition, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Alert, Button, ConfirmDialog, Dialog, useToast } from '@/components/ui';
import { listText } from '@/lib/lease-create/format';
import workspace from '../workspace/WorkspaceOverview.module.css';

type Deletion<Removal> = {
  noun: 'repair' | 'tenant' | 'application';
  title: string;
  /** What is deleted with it, or null once it is gone. */
  find: () => Promise<Removal | null>;
  /** `named`: what the question said is deleted with it. Other answers ask once more. */
  erase: (named: string[]) => Promise<{ deleted: true } | { removal: Removal } | null>;
  /** What is said where it can't be deleted. */
  kept: (removal: Removal) => { title: string; description: string } | null;
  /** Its page is none any more. */
  leave: () => void;
};

/** Takes away what was entered by mistake, or says why it stays on record. */
export function useDeletion<Removal extends { gone: string[] }>({
  noun,
  title,
  find,
  erase,
  kept,
  leave,
}: Deletion<Removal>) {
  const toast = useToast();
  const [asked, setAsked] = useState<Removal | null>(null);
  /** It is another question than before. */
  const [changed, setChanged] = useState(false);
  const [problem, setProblem] = useState('');
  /** Before anything is asked, and once that is answered. */
  const [busy, begin] = useTransition();
  const [pending, start] = useTransition();
  const [failed, gone] = [
    `The ${noun} could not be deleted. Try again.`,
    `This ${noun} is gone. Reload the page.`,
  ];
  const close = () => setAsked(null);
  const show = (removal: Removal, again: boolean) => {
    setProblem('');
    setChanged(again);
    setAsked(removal);
  };
  const ask = () =>
    begin(async () => {
      if (busy) return;
      const removal = await find().catch(() => failed);
      if (removal && typeof removal === 'object') show(removal, false);
      else toast.error(removal ?? gone);
    });
  const remove = (named: string[]) =>
    start(async () => {
      if (pending) return;
      setProblem('');
      const answer = await erase(named).catch(() => failed);
      if (typeof answer === 'string') setProblem(answer);
      else if (!answer) setProblem(gone);
      else if ('removal' in answer) show(answer.removal, true);
      else leave();
    });
  const question = (removal: Removal) => {
    const why = kept(removal);
    if (why)
      return (
        <Dialog
          open
          onClose={close}
          size="sm"
          {...why}
          footer={<Button onClick={close}>Close</Button>}
        />
      );
    return (
      <ConfirmDialog
        open
        onClose={() => pending || close()}
        title={title}
        description={
          removal.gone.length
            ? `This also deletes ${listText(removal.gone)}. It can’t be undone.`
            : 'This can’t be undone.'
        }
        confirmLabel={pending ? 'Deleting…' : `Delete ${noun}`}
        pending={pending}
        onConfirm={() => remove(removal.gone)}
      >
        {changed && <Alert tone="warning">This has changed since you opened it.</Alert>}
        {problem && <Alert tone="error">{problem}</Alert>}
      </ConfirmDialog>
    );
  };
  return { ask, busy, dialog: asked && createPortal(question(asked), document.body) };
}

/** The same with a button of its own, at the end of a page. */
export function DeleteRow<Removal extends { gone: string[] }>({
  children,
  ...deletion
}: Deletion<Removal> & {
  /** What else can be done with it, after the button. */
  children?: ReactNode;
}) {
  const { ask, busy, dialog } = useDeletion(deletion);
  return (
    <div className={workspace.archiveRow}>
      <Button size="sm" variant="danger" aria-busy={busy} onClick={ask}>
        Delete {deletion.noun}
      </Button>
      {children}
      {dialog}
    </div>
  );
}
