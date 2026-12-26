'use client';

import { createContext, useContext, useEffect } from 'react';
import styles from './shell.module.css';

/** A count beside the name of a place. */
export const Count = ({ count, what = 'waiting' }: { count: number; what?: string }) =>
  count > 0 ? (
    <span className={styles.count}>
      {count > 99 ? '99+' : count}
      <span className="sr-only"> {what}</span>
    </span>
  ) : null;

export const WaitingContext = createContext<(count: number | null) => void>(() => {});

/** Says how much waits on Today, on a page that knows it and changes it. */
export function useWaiting(count: number) {
  const tell = useContext(WaitingContext);
  useEffect(() => {
    tell(count);
    return () => tell(null);
  }, [tell, count]);
}
