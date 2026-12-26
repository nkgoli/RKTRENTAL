'use client';

import { useOptimistic, useTransition } from 'react';
import { Switch } from '../ui/Forms';
import { useToast } from '../ui/Toast';
import styles from './account-menu.module.css';
import { setEmailNoticesAction } from './email-notices';

/** Somebody's own say in the emails they get without having asked for them. */
export function EmailNotices({ on: saved }: { on: boolean }) {
  const toast = useToast();
  const [on, show] = useOptimistic(saved);
  const [, start] = useTransition();
  const turn = (next: boolean) =>
    start(async () => {
      show(next);
      try {
        await setEmailNoticesAction(next);
      } catch {
        toast.error('That was not saved. Try again.');
      }
    });
  return (
    <div className={styles.setting}>
      <span aria-hidden="true">Email notices</span>
      <Switch on={on} label="Email notices" onChange={turn} />
    </div>
  );
}
