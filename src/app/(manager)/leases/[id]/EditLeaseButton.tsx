'use client';

import { useActionState, useState } from 'react';
import { Alert, Button, ConfirmDialog } from '@/components/ui';
import { listText } from '@/lib/lease-create/format';
import { editLeaseAction, type LeaseFormState } from '../actions';

const initial: LeaseFormState = {};

/** Takes a started lease back to the builder. Says what stops until it is sent again. */
export function EditLeaseButton({
  leaseId,
  sent,
  signed,
}: {
  leaseId: string;
  sent: boolean;
  /** Who has signed so far. */
  signed: string[];
}) {
  const [state, action, pending] = useActionState(editLeaseAction, initial);
  const [open, setOpen] = useState(false);
  const [dismissed, setDismissed] = useState(initial);
  const error = state !== dismissed ? state.message : undefined;
  return (
    <>
      <Button type="button" variant="secondary" size="sm" onClick={() => setOpen(true)}>
        Edit lease
      </Button>
      <ConfirmDialog
        open={open}
        onClose={() => {
          if (pending) return;
          setDismissed(state);
          setOpen(false);
        }}
        title="Edit this lease?"
        description={[
          `It goes back to a draft until you ${sent ? 'send' : 'start'} it again.`,
          sent
            ? 'Its unpaid charges are removed and its signing link stops working.'
            : 'Its unpaid charges are removed.',
          signed.length > 0 && `${listText(signed)} will have to sign again.`,
        ]
          .filter(Boolean)
          .join(' ')}
        confirmLabel={pending ? 'Opening…' : 'Edit lease'}
        tone="primary"
        pending={pending}
        action={action}
        fields={{ leaseId }}
      >
        {error && <Alert tone="error">{error}</Alert>}
      </ConfirmDialog>
    </>
  );
}
