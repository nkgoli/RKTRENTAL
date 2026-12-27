'use client';

import { useRouter } from 'next/navigation';
import { useId, useState, useTransition, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { useEntry } from '@/components/look/useEntry';
import {
  Alert,
  Button,
  ConfirmDialog,
  Dialog,
  useToast,
  type ButtonVariant,
} from '@/components/ui';
import { listText } from '@/lib/lease-create/format';
import type { LeavingDates } from '@/lib/leases/close';
import type { LeaseEnding } from '@/lib/leases/ended';
import { LeavingDate } from './LeavingDate';
import { changeLastDayAction, removeNoticeAction, reopenEndedAction } from './ending-actions';
import type { Saved } from './saved';

/** The day somebody left, put right. */
export function EditLastDay({
  leaseId,
  days,
  label,
  children,
}: {
  leaseId: string;
  days: LeavingDates;
  /** What the day is called on this page. */
  label: string;
  /** What the button says, if it doesn't stand beside the day. */
  children?: string;
}) {
  const id = useId();
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const { form, problems, message, pending, save, forget } = useEntry<{ left?: string }>({
    noun: 'date',
    id: null,
    onSave: (_, data) => changeLastDayAction(leaseId, data),
    onSaved: () => {
      toast.success('Date saved');
      setOpen(false);
      router.refresh();
    },
  });
  return (
    <>
      <Button
        type="button"
        size="sm"
        aria-label={children ? undefined : `Edit ${label.toLowerCase()}`}
        onClick={() => setOpen(true)}
      >
        {children ?? 'Edit'}
      </Button>
      {open && (
        <Dialog
          open
          onClose={() => {
            if (pending) return;
            forget();
            setOpen(false);
          }}
          title={label}
          size="sm"
          footer={
            <>
              <Button type="button" disabled={pending} onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                form={id}
                variant="primary"
                disabled={pending}
                aria-busy={pending || undefined}
              >
                {pending ? 'Saving…' : 'Save'}
              </Button>
            </>
          }
        >
          <form
            ref={form}
            id={id}
            className="form"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              save(new FormData(event.currentTarget));
            }}
          >
            {message && !problems.left && <Alert tone="error">{message}</Alert>}
            <LeavingDate label="Date" dates={days} error={problems.left} />
          </form>
        </Dialog>
      )}
    </>
  );
}

/** Asks first, and says in the same dialog why something can't be done. */
function Ask({
  label,
  title,
  description,
  run,
  done,
  onDone,
  variant = 'ghost',
  className,
}: {
  label: string;
  title: string;
  description: ReactNode;
  run: () => Promise<Saved>;
  done: string;
  onDone?: () => void;
  variant?: ButtonVariant;
  className?: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [problem, setProblem] = useState('');
  const [pending, start] = useTransition();
  return (
    <>
      <Button
        type="button"
        variant={variant}
        size="sm"
        className={className}
        onClick={() => {
          setProblem('');
          setOpen(true);
        }}
      >
        {label}
      </Button>
      <ConfirmDialog
        open={open}
        onClose={() => pending || setOpen(false)}
        title={title}
        description={description}
        confirmLabel={label}
        tone="primary"
        pending={pending}
        onConfirm={() =>
          start(async () => {
            setProblem('');
            try {
              const saved = await run();
              if ('problems' in saved)
                return setProblem(saved.message ?? 'That did not work. Try again.');
              toast.success(done);
              // Nothing outside can have the focus until it is closed.
              flushSync(() => setOpen(false));
              onDone?.();
              router.refresh();
            } catch {
              setProblem('The lease could not be saved. Try again.');
            }
          })
        }
      >
        {problem && <Alert tone="error">{problem}</Alert>}
      </ConfirmDialog>
    </>
  );
}

/** Undoes the end of a lease. */
export function ReopenLease({
  leaseId,
  placeLabel,
  reopen: { draft, rent, autopay },
  movedOut = false,
}: {
  leaseId: string;
  placeLabel: string;
  reopen: NonNullable<LeaseEnding['reopen']>;
  /** Said of the person who lived there, not of their lease. */
  movedOut?: boolean;
}) {
  const what = draft ? 'draft' : 'lease';
  const follows = [
    rent && 'Rent goes on from where it stopped.',
    autopay.length > 0 &&
      `Autopay stays off until ${listText(autopay)} ${autopay.length > 1 ? 'turn' : 'turns'} it on again.`,
  ].filter(Boolean);
  return (
    <Ask
      label={movedOut ? 'Undo move-out' : `Reopen ${what}`}
      title={movedOut ? 'Undo this move-out?' : `Reopen this ${what}?`}
      description={
        <>
          <strong>{placeLabel}</strong>
          {follows.length > 0 && (
            <>
              <br />
              {follows.join(' ')}
            </>
          )}
        </>
      }
      run={() => reopenEndedAction(leaseId)}
      done={movedOut ? 'Move-out undone' : draft ? 'Draft reopened' : 'Lease reopened'}
      variant={movedOut ? 'secondary' : 'ghost'}
    />
  );
}

/** Takes a notice away again. */
export function RemoveNotice({
  leaseId,
  placeLabel,
  onDone,
  className,
}: {
  leaseId: string;
  placeLabel: string;
  onDone?: () => void;
  className?: string;
}) {
  return (
    <Ask
      label="Remove notice"
      title="Remove this notice?"
      description={<strong>{placeLabel}</strong>}
      run={() => removeNoticeAction(leaseId)}
      done="Notice removed"
      onDone={onDone}
      className={className}
    />
  );
}
