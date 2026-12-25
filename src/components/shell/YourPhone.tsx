'use client';

import { useId, useState, useTransition } from 'react';
import { saveOwnPhoneAction } from '@/app/(manager)/own-phone';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Field, Input } from '../ui/Forms';
import { useToast } from '../ui/Toast';

/** Where a manager says at which number tenants reach them. */
export function YourPhone({
  phone,
  open,
  close,
}: {
  phone: string | null;
  open: boolean;
  close: () => void;
}) {
  const toast = useToast();
  const form = useId();
  const [problem, setProblem] = useState('');
  const [pending, start] = useTransition();
  const leave = () => {
    setProblem('');
    close();
  };
  return (
    <Dialog
      open={open}
      onClose={leave}
      title="Your phone"
      size="sm"
      footer={
        <>
          <Button onClick={leave}>Cancel</Button>
          <Button type="submit" form={form} variant="primary" disabled={pending}>
            {pending ? 'Saving…' : 'Save'}
          </Button>
        </>
      }
    >
      {open && (
        <form
          id={form}
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            const typed = String(new FormData(event.currentTarget).get('phone') ?? '');
            start(async () => {
              try {
                const wrong = await saveOwnPhoneAction(typed);
                if (wrong) return setProblem(wrong);
                toast.success(typed.trim() ? 'Phone saved.' : 'Phone removed.');
                leave();
              } catch {
                setProblem('That was not saved. Try again.');
              }
            });
          }}
        >
          <Field label="Phone" hint="Shown to your tenants." error={problem}>
            <Input
              name="phone"
              type="tel"
              autoComplete="tel"
              maxLength={40}
              defaultValue={phone ?? ''}
              onChange={() => setProblem('')}
            />
          </Field>
        </form>
      )}
    </Dialog>
  );
}
