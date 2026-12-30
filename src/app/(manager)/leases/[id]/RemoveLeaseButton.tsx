'use client';

import { useActionState, useState } from 'react';
import { Alert, Button } from '@/components/ui';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { listText } from '@/lib/lease-create/format';
import { removeLeaseAction, type DeleteDraftState } from '../actions';
import styles from './lease-detail.module.css';

const initial: DeleteDraftState = {};

/** Takes away a lease that was entered by mistake, before anything has happened with it. */
export function RemoveLeaseButton({
  leaseId,
  placeLabel,
  tenants,
  staying,
  notes = 0,
}: {
  leaseId: string;
  placeLabel: string;
  /** How many are on it. */
  tenants: number;
  /** Those the app knows from something else as well. */
  staying: string[];
  /** How many the team wrote about it. */
  notes?: number;
}) {
  const [state, action, pending] = useActionState(removeLeaseAction, initial);
  const [open, setOpen] = useState(false);
  const [dismissed, setDismissed] = useState(initial);
  const problem = state !== dismissed && state.message;
  const people = tenants === 1 ? 'tenant' : 'tenants';
  const things = notes
    ? `charges, files and ${notes === 1 ? 'note' : 'notes'}`
    : 'charges and files';
  const goes = !staying.length
    ? `Its ${people}, ${things} go too.`
    : staying.length < tenants
      ? `Its ${people}, ${things} go too, except ${listText(staying)}.`
      : `Its ${things} go too. Its ${people} ${tenants === 1 ? 'stays' : 'stay'}.`;
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className={styles.ending}
        onClick={() => setOpen(true)}
      >
        Remove lease
      </Button>
      <ConfirmDialog
        open={open}
        onClose={() => {
          if (pending) return;
          setDismissed(state);
          setOpen(false);
        }}
        title="Remove this lease?"
        description={
          <>
            <strong>{placeLabel}</strong>
            <br />
            {goes} This can’t be undone.
          </>
        }
        confirmLabel={pending ? 'Removing…' : 'Remove lease'}
        pending={pending}
        action={action}
        fields={{ leaseId }}
      >
        {problem && <Alert tone="error">{problem}</Alert>}
      </ConfirmDialog>
    </>
  );
}
