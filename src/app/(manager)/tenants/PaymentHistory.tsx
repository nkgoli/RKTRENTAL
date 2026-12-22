'use client';
import { useState, type ReactNode } from 'react';
import { Button } from '@/components/ui';
import styles from './tenants.module.css';

export function PaymentHistory({
  children,
  count,
  total,
}: {
  children: ReactNode;
  /** Payments on this page, and on all of them. */
  count: number;
  total: number;
}) {
  const [expanded, setExpanded] = useState(false);
  return (
    <div className={styles.paymentHistory} data-expanded={expanded}>
      {children}
      {count > 3 && (
        <Button
          className={styles.paymentToggle}
          variant="ghost"
          size="sm"
          onClick={() => setExpanded(!expanded)}
          aria-expanded={expanded}
        >
          {expanded
            ? 'Show fewer'
            : count === total
              ? `Show all ${count}`
              : `Show ${count} of ${total}`}
        </Button>
      )}
    </div>
  );
}
