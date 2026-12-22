'use client';

import { useEffect, useId, useRef, useState, useSyncExternalStore, useTransition } from 'react';
import { createPortal } from 'react-dom';
import {
  removeOwnerAction,
  saveOwnerAction,
  type OwnerProblems,
} from '@/app/(manager)/owners/actions';
import { Alert, Button, ConfirmDialog, Dialog, Field, Input } from '@/components/ui';
import type { SavedOwner } from '@/lib/owners/service';
import styles from './owners.module.css';

export type KnownOwner = {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  /** They sign in already, so a new email is a new login. */
  active: boolean;
  removable: boolean;
};

const never = () => () => {};

/**
 * Adds an owner, or changes how one is reached. Rendered only while it is open, and outside the page
 * it was opened from: in a form inside another form, Save would never reach us, and the browser
 * would send what was entered as part of the address.
 */
export function OwnerDialog({
  owner,
  onClose,
  onSaved,
  onRemoved,
}: {
  owner?: KnownOwner;
  onClose: () => void;
  onSaved: (owner: SavedOwner) => void;
  onRemoved?: () => void;
}) {
  const formId = useId();
  const form = useRef<HTMLFormElement>(null);
  const [email, setEmail] = useState(owner?.email ?? '');
  const [problems, setProblems] = useState<OwnerProblems>({});
  const [message, setMessage] = useState('');
  const [removing, setRemoving] = useState(false);
  const [pending, start] = useTransition();
  const inBrowser = useSyncExternalStore(
    never,
    () => true,
    () => false,
  );
  const moved = owner?.active && email.trim().toLowerCase() !== owner.email.trim().toLowerCase();

  useEffect(() => {
    form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [problems]);

  const save = (data: FormData) =>
    start(async () => {
      setMessage('');
      try {
        const saved = await saveOwnerAction(owner?.id ?? null, data);
        if ('owner' in saved) return onSaved(saved.owner);
        setProblems(saved.problems);
        setMessage(saved.message ?? '');
      } catch {
        setMessage('The owner could not be saved. Try again.');
      }
    });

  const remove = () =>
    start(async () => {
      setMessage('');
      try {
        const { message: refused } = await removeOwnerAction(owner!.id);
        if (!refused) return onRemoved?.();
        setMessage(refused);
      } catch {
        setMessage('The owner could not be removed. Try again.');
      }
      setRemoving(false);
    });

  if (!inBrowser) return null;
  return createPortal(
    <>
      <Dialog
        open
        onClose={onClose}
        title={owner ? 'Edit owner' : 'New owner'}
        size="sm"
        footer={
          <>
            {owner?.removable && (
              <Button
                variant="danger"
                className={styles.remove}
                disabled={pending}
                onClick={() => setRemoving(true)}
              >
                Remove
              </Button>
            )}
            <Button onClick={onClose}>Cancel</Button>
            <Button type="submit" form={formId} variant="primary" disabled={pending}>
              {pending ? 'Saving…' : owner ? 'Save' : 'Add owner'}
            </Button>
          </>
        }
      >
        <form
          id={formId}
          ref={form}
          className="form"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            // Nor is it an answer to whatever form this was opened from.
            event.stopPropagation();
            save(new FormData(event.currentTarget));
          }}
        >
          {message && <Alert tone="error">{message}</Alert>}
          <Field label="Name" error={problems.name}>
            <Input name="name" defaultValue={owner?.name} autoComplete="off" required />
          </Field>
          <Field label="Email" error={problems.email}>
            <Input
              name="email"
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              autoComplete="off"
              required
            />
          </Field>
          <Field label="Phone" optional error={problems.phone}>
            <Input name="phone" type="tel" defaultValue={owner?.phone ?? ''} autoComplete="off" />
          </Field>
          {moved && (
            <p className={styles.consequence}>
              {owner.email} stops working. {owner.name} chooses a new password.
            </p>
          )}
        </form>
      </Dialog>
      {owner && (
        <ConfirmDialog
          open={removing}
          onClose={() => setRemoving(false)}
          title={`Remove ${owner.name}?`}
          description={owner.active ? `${owner.email} stops working.` : undefined}
          confirmLabel={pending ? 'Removing…' : 'Remove'}
          pending={pending}
          onConfirm={remove}
        />
      )}
    </>,
    document.body,
  );
}
