import type { ReactNode } from 'react';
import look from '@/components/look/look.module.css';
import type { UnconfirmedMethod } from '@/lib/payments/methods';
import { detailOf, nameOf } from '@/lib/tenant-pay/core';
import styles from '../tenant.module.css';
import { PayIcon } from './PayIcon';

/** Said once a bank account was added that has to be confirmed. */
export const CONFIRM_LATER =
  'Bank account added. Confirm it once a small deposit arrives, in 1–2 business days.';

/** Bank accounts that nothing can be paid with yet: a small deposit has to be confirmed first. */
export function Unconfirmed({
  methods,
  children,
}: {
  methods: UnconfirmedMethod[];
  /** What else can be done with one. */
  children?: (method: UnconfirmedMethod) => ReactNode;
}) {
  if (!methods.length) return null;
  return (
    <ul className={styles.options} aria-label="To confirm">
      {methods.map((method) => (
        <li key={method.id} className={styles.option}>
          <PayIcon name={method.type} />
          <span>
            <b>{nameOf(method)}</b>
            <small>{detailOf(method)}</small>
            <small>
              <a className={look.text} href={method.confirmUrl}>
                Confirm the small deposit
              </a>
            </small>
          </span>
          {children?.(method)}
        </li>
      ))}
    </ul>
  );
}
