'use client';

import { useState, useTransition } from 'react';
import { createPortal } from 'react-dom';
import { deleteRepairAction, loadRepairRemovalAction } from '@/app/(manager)/maintenance/actions';
import { Alert, Button, ConfirmDialog, Dialog, useToast } from '@/components/ui';
import { listText } from '@/lib/lease-create/format';
import type { RepairRemoval } from '@/lib/maintenance/remove';
import workspace from '../workspace/WorkspaceOverview.module.css';

const FAILED = 'The repair could not be deleted. Try again.';
const GONE = 'This repair is gone. Reload the page.';

/** At the end of its page: takes away a repair that was entered by mistake, or says why it stays. */
export function DeleteRepair({
  id,
  cancelled,
  leave,
}: {
  id: string;
  cancelled: boolean;
  /** Where it was is no page any more. */
  leave: () => void;
}) {
  const toast = useToast();
  const [asked, setAsked] = useState<RepairRemoval | null>(null);
  /** It is another question than before. */
  const [changed, setChanged] = useState(false);
  const [problem, setProblem] = useState('');
  /** Before anything is asked, and once that is answered. */
  const [busy, begin] = useTransition();
  const [pending, start] = useTransition();
  const close = () => setAsked(null);
  const ask = (removal: RepairRemoval, again: boolean) => {
    setProblem('');
    setChanged(again);
    setAsked(removal);
  };
  const open = () =>
    begin(async () => {
      if (busy) return;
      const removal = await loadRepairRemovalAction(id).catch(() => FAILED);
      if (removal && typeof removal === 'object') ask(removal, false);
      else toast.error(removal ?? GONE);
    });
  const erase = ({ gone }: RepairRemoval) =>
    start(async () => {
      if (pending) return;
      setProblem('');
      const answer = await deleteRepairAction(id, gone).catch(() => FAILED);
      if (typeof answer === 'string') setProblem(answer);
      else if (!answer) setProblem(GONE);
      else if ('removal' in answer) ask(answer.removal, true);
      else leave();
    });
  const question = ({ kept, gone }: RepairRemoval) => {
    if (kept)
      return (
        <Dialog
          open
          onClose={close}
          size="sm"
          title="This repair can’t be deleted"
          description={`${kept}, so it stays on record.${cancelled ? '' : ' Set its status to Cancelled instead.'}`}
          footer={<Button onClick={close}>Close</Button>}
        />
      );
    return (
      <ConfirmDialog
        open
        onClose={() => pending || close()}
        title="Delete this repair?"
        description={
          gone.length
            ? `This also deletes ${listText(gone)}. It can’t be undone.`
            : 'This can’t be undone.'
        }
        confirmLabel={pending ? 'Deleting…' : 'Delete repair'}
        pending={pending}
        onConfirm={() => erase({ kept, gone })}
      >
        {changed && <Alert tone="warning">This has changed since you opened it.</Alert>}
        {problem && <Alert tone="error">{problem}</Alert>}
      </ConfirmDialog>
    );
  };
  return (
    <div className={workspace.archiveRow}>
      <Button size="sm" variant="danger" aria-busy={busy} onClick={open}>
        Delete repair
      </Button>
      {asked && createPortal(question(asked), document.body)}
    </div>
  );
}
