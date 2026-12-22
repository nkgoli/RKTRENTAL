'use client';

import { useOptimistic, useTransition } from 'react';
import { setEmailNoticesAction } from '@/app/(tenant)/email-notices';
import { Switch } from '../ui/Forms';
import { useToast } from '../ui/Toast';
import styles from './account-menu.module.css';

/** A tenant's own say in the emails they get about rent, repairs and the end of their lease. */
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
