'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import look from '@/components/look/look.module.css';
import { Alert, Button, ConfirmDialog, cx, useToast, type ButtonVariant } from '@/components/ui';
import type { Saved } from './saved';

/** Asks first, and says in the same dialog why something can't be done. */
export function Ask({
  label,
  name,
  title,
  description,
  run,
  done,
  failed = 'The lease could not be saved. Try again.',
  onDone,
  variant = 'ghost',
  className,
}: {
  label: string;
  /** What it is about, where several stand on a page. It begins with the label. */
  name?: string;
  title: string;
  description: ReactNode;
  run: () => Promise<Saved>;
  done: string;
  /** Said where nobody knows why it didn't work. */
  failed?: string;
  onDone?: () => void;
  /** With `text`, it stands in a line of text. */
  variant?: ButtonVariant | 'text';
  className?: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [problem, setProblem] = useState('');
  const [pending, start] = useTransition();
  const ask = {
    type: 'button',
    'aria-label': name,
    onClick: () => {
      setProblem('');
      setOpen(true);
    },
  } as const;
  return (
    <>
      {variant === 'text' ? (
        <button {...ask} className={cx(look.text, className)}>
          {label}
        </button>
      ) : (
        <Button {...ask} variant={variant} size="sm" className={className}>
          {label}
        </Button>
      )}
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
              setProblem(failed);
            }
          })
        }
      >
        {problem && <Alert tone="error">{problem}</Alert>}
      </ConfirmDialog>
    </>
  );
}
