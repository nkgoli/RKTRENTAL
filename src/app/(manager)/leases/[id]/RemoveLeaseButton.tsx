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
}: {
  leaseId: string;
  placeLabel: string;
  /** How many are on it. */
  tenants: number;
  /** Those the app knows from something else as well. */
  staying: string[];
}) {
  const [state, action, pending] = useActionState(removeLeaseAction, initial);
  const [open, setOpen] = useState(false);
  const [dismissed, setDismissed] = useState(initial);
  const problem = state !== dismissed && state.message;
  const people = tenants === 1 ? 'tenant' : 'tenants';
  const goes = !staying.length
    ? `Its ${people}, charges and files go too.`
    : staying.length < tenants
      ? `Its ${people}, charges and files go too, except ${listText(staying)}.`
      : `Its charges and files go too. Its ${people} ${tenants === 1 ? 'stays' : 'stay'}.`;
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
