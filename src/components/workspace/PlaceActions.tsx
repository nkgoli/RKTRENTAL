'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition, type MouseEvent, type TransitionStartFunction } from 'react';
import { createPortal, flushSync } from 'react-dom';
import {
  archiveAction,
  deletePlaceAction,
  loadRemovalAction,
} from '@/app/(manager)/properties/home-actions';
import { load } from '@/components/shell/go';
import { Alert, Button, ConfirmDialog, Dialog, useToast } from '@/components/ui';
import { listText } from '@/lib/lease-create/format';
import type { Place, Removal } from '@/lib/properties/removal';
import styles from './WorkspaceOverview.module.css';

type Noun = 'unit' | 'property';
type What = {
  place: Place;
  noun: Noun;
  /** "Unit 4B" */
  name: string;
};
const NAMES: Record<Noun, string> = { unit: 'Unit', property: 'Property' };
const FAILED = 'That did not work. Try again.';

/** Takes it off every list, or puts it back. Says why it can't. */
async function put({ place }: What, archived: boolean): Promise<string | null> {
  const saved = await archiveAction(place, archived);
  return 'problems' in saved ? (saved.message ?? FAILED) : null;
}

/** At the end of its page: puts it away, brings it back, and deletes what was added by mistake. */
export function PlaceActions({
  archived,
  restorable = true,
  after,
  ...what
}: What & {
  archived: boolean;
  /** A unit of an archived building comes back with it. */
  restorable?: boolean;
  /** Where to go once it is deleted. */
  after: string;
}) {
  const { place, noun, name } = what;
  const router = useRouter();
  const toast = useToast();
  const [asked, setAsked] = useState<'archive' | Removal | null>(null);
  /** It is another question than before. */
  const [changed, setChanged] = useState(false);
  const [problem, setProblem] = useState('');
  /** Before anything is asked, and once that is answered. */
  const [busy, begin] = useTransition();
  const [pending, start] = useTransition();
  const close = () => setAsked(null);
  const ask = (question: 'archive' | Removal, again = false) => {
    setProblem('');
    setChanged(again);
    setAsked(question);
  };
  /** `tell` says what went wrong, where somebody is looking. */
  const run = (
    start: TransitionStartFunction,
    work: () => Promise<string | null>,
    tell: (problem: string) => void,
  ) =>
    start(async () => {
      if (busy || pending) return;
      setProblem('');
      const why = await work().catch(() => FAILED);
      if (why) tell(why);
    });
  const move = async (to: boolean) => {
    const why = await put(what, to);
    if (why) return why;
    flushSync(close);
    toast.success(`${NAMES[noun]} ${to ? 'archived' : 'restored'}`);
    router.refresh();
    return null;
  };
  const askToDelete = async () => {
    const removal = await loadRemovalAction(place);
    if (!removal) return `This ${noun} is gone. Reload the page.`;
    ask(removal);
    return null;
  };
  const erase = async ({ gone }: Removal) => {
    const answer = await deletePlaceAction(place, gone);
    if ('problem' in answer) return answer.problem;
    if ('removal' in answer) {
      ask(answer.removal, true);
      return null;
    }
    load(after);
    return null;
  };

  const question = () => {
    if (!asked) return null;
    const notes = (
      <>
        {changed && <Alert tone="warning">This has changed since you opened it.</Alert>}
        {problem && <Alert tone="error">{problem}</Alert>}
      </>
    );
    const toArchive = {
      open: true,
      onClose: () => pending || close(),
      confirmLabel: pending ? 'Archiving…' : `Archive ${noun}`,
      tone: 'primary',
      pending,
      onConfirm: () => run(start, () => move(true), setProblem),
      children: notes,
    } as const;
    if (asked === 'archive')
      return (
        <ConfirmDialog
          {...toArchive}
          title={`Archive ${name}?`}
          description="It leaves your lists until you restore it."
        />
      );
    if (!asked.kept.length)
      return (
        <ConfirmDialog
          open
          onClose={() => pending || close()}
          title={`Delete ${name}?`}
          description={
            asked.gone.length
              ? `This also deletes ${listText(asked.gone)}. It can’t be undone.`
              : 'This can’t be undone.'
          }
          confirmLabel={pending ? 'Deleting…' : `Delete ${noun}`}
          pending={pending}
          onConfirm={() => run(start, () => erase(asked), setProblem)}
        >
          {notes}
        </ConfirmDialog>
      );
    const title = `${name} can’t be deleted`;
    const why = `It still has ${listText(asked.kept)}.`;
    if (!archived)
      return (
        <ConfirmDialog
          {...toArchive}
          title={title}
          description={`${why} Archive it to keep them on record.`}
        />
      );
    return (
      <Dialog
        open
        onClose={close}
        size="sm"
        title={title}
        description={why}
        footer={<Button onClick={close}>Close</Button>}
      >
        {notes}
      </Dialog>
    );
  };

  return (
    <div className={styles.archiveRow}>
      <Button
        size="sm"
        variant="danger"
        aria-busy={busy}
        onClick={() => run(begin, askToDelete, toast.error)}
      >
        Delete {noun}
      </Button>
      {(restorable || !archived) && (
        <Button
          size="sm"
          aria-busy={busy}
          onClick={() => (archived ? run(begin, () => move(false), toast.error) : ask('archive'))}
        >
          {archived ? 'Restore' : 'Archive'} {noun}
        </Button>
      )}
      {asked && createPortal(question(), document.body)}
    </div>
  );
}

/** Brings back what is on the list of things that were put away. The list is a `data-archived`. */
export function Restore(what: What) {
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = useTransition();
  const restore = ({ currentTarget }: MouseEvent<HTMLElement>) =>
    start(async () => {
      if (pending) return;
      const why = await put(what, false).catch(() => FAILED);
      if (why) return void toast.error(why);
      // The row is about to go.
      currentTarget.closest<HTMLElement>('[data-archived]')?.focus({ preventScroll: true });
      toast.success(`${NAMES[what.noun]} restored`);
      router.refresh();
    });
  return (
    <Button
      size="sm"
      variant="ghost"
      aria-label={`Restore ${what.name}`}
      aria-busy={pending}
      onClick={restore}
    >
      Restore
    </Button>
  );
}
