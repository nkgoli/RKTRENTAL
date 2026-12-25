'use client';

import { useActionState, useEffect, useState } from 'react';
import { deleteDraftLeaseAction, type DeleteDraftState } from '@/app/(manager)/leases/actions';
import { Action, Alert } from '@/components/ui';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';

export type DeleteDraftReturn = 'leases' | 'leasing' | 'property' | 'unit';

const initial: DeleteDraftState = {};

type Draft = {
  leaseId: string;
  /** Property and unit, as shown in the surrounding list ("18 Elm Street · Unit 2"). */
  placeLabel: string;
  tenantName?: string;
  /** The draft renews another lease; the dialog says that lease is kept. */
  renewal?: boolean;
  /** Uploaded files removed with the draft, when known. */
  fileCount?: number;
  returnTo?: DeleteDraftReturn;
  /** Reports the confirmed delete starting and settling, so the host can hold its own writes. */
  onPendingChange?: (pending: boolean) => void;
};

/**
 * Asks before an unsent draft lease is deleted. The server re-checks eligibility; a refusal stays
 * in the dialog, success redirects to a fresh load of the list the manager came from so every count
 * and section reflects the deletion.
 */
export function DeleteDraftDialog({
  open,
  onClose,
  leaseId,
  placeLabel,
  tenantName,
  renewal = false,
  fileCount = 0,
  returnTo = 'leases',
  onPendingChange,
}: Draft & { open: boolean; onClose: () => void }) {
  const [state, action, pending] = useActionState(deleteDraftLeaseAction, initial);
  const [dismissed, setDismissed] = useState<DeleteDraftState>(initial);
  // Success redirects on the server, so `pending` lasts until the next page loads.
  useEffect(() => {
    onPendingChange?.(pending);
  }, [pending, onPendingChange]);
  const error = state.message && state !== dismissed ? state.message : null;
  const files =
    fileCount > 0 ? ` and its ${fileCount === 1 ? 'uploaded file' : `${fileCount} files`}` : '';
  return (
    <ConfirmDialog
      open={open}
      onClose={() => {
        if (pending) return;
        setDismissed(state);
        onClose();
      }}
      title={`Delete draft lease for ${placeLabel}?`}
      description={
        <>
          {(tenantName || files) &&
            `Deletes the draft${tenantName ? ` for ${tenantName}` : ''}${files}. `}
          {renewal && 'The current lease stays active. '}This can’t be undone.
        </>
      }
      confirmLabel={pending ? 'Deleting…' : 'Delete draft'}
      pending={pending}
      action={action}
      fields={{ leaseId, returnTo }}
    >
      {error && <Alert tone="error">{error}</Alert>}
    </ConfirmDialog>
  );
}

/** "Delete draft" for an unsent draft lease: a danger action that asks first. */
export function DeleteDraftButton({
  text = 'Delete draft',
  disabled = false,
  className,
  ...draft
}: Draft & {
  /** Visible text; null renders an icon-only action named by the full label. */
  text?: string | null;
  /** Another operation on the draft (a save or send) is in flight; the action cannot open. */
  disabled?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Action
        icon="trash"
        tone="danger"
        text={text ?? undefined}
        label={`Delete draft lease for ${draft.placeLabel}`}
        className={className}
        disabled={disabled}
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
      />
      <DeleteDraftDialog {...draft} open={open} onClose={() => setOpen(false)} />
    </>
  );
}
