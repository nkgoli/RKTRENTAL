'use client';

import { useOptimistic, useState, useTransition, type ComponentProps } from 'react';
import { ConfirmDialog, Switch, useToast } from '@/components/ui';
import { Setting } from './Settings';

/** A setting that is just on or off. What saves it brings the page up to date as well. */
export function SwitchSetting({
  on: saved,
  disabled,
  save,
  said,
  ask,
  ...about
}: Omit<ComponentProps<typeof Setting>, 'children'> & {
  on: boolean;
  disabled?: boolean;
  save: (on: boolean) => Promise<{ problem?: string }>;
  /** What is said once it is saved. */
  said: (on: boolean) => string;
  /** Asked before it is turned on, or off. */
  ask?:
    | false
    | (Pick<
        ComponentProps<typeof ConfirmDialog>,
        'title' | 'description' | 'confirmLabel' | 'tone'
      > & { before: boolean });
}) {
  const toast = useToast();
  const [on, change] = useOptimistic(saved);
  const [asking, setAsking] = useState(false);
  const [pending, start] = useTransition();
  const turn = (next: boolean) =>
    start(async () => {
      change(next);
      try {
        const { problem } = await save(next);
        if (problem) toast.error(problem);
        else toast.success(said(next));
      } catch {
        toast.error('That was not saved. Try again.');
      }
      setAsking(false);
    });
  return (
    <Setting {...about}>
      <Switch
        on={on}
        label={about.name}
        disabled={disabled}
        onChange={(next) => (ask && ask.before === next ? setAsking(true) : turn(next))}
      />
      {ask && (
        <ConfirmDialog
          open={asking}
          onClose={() => setAsking(false)}
          title={ask.title}
          description={ask.description}
          confirmLabel={pending ? 'Saving…' : ask.confirmLabel}
          tone={ask.tone}
          pending={pending}
          onConfirm={() => turn(ask.before)}
        />
      )}
    </Setting>
  );
}
