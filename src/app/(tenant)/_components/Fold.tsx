'use client';

import { useCallback, useRef, type ReactNode } from 'react';
import look from '@/components/look/look.module.css';
import { Icon } from '@/components/shell/Icons';
import { useAsked } from '@/components/shell/section';
import styles from '../tenant.module.css';

/** A row that opens. An address that names it opens it too. */
export function Fold({
  id,
  name,
  says,
  children,
}: {
  id: string;
  name: string;
  says: string;
  children: ReactNode;
}) {
  const fold = useRef<HTMLDetailsElement>(null);
  useAsked(
    `#${id}`,
    useCallback(() => {
      if (fold.current) fold.current.open = true;
    }, []),
  );
  return (
    <details id={id} className={styles.fold} ref={fold}>
      <summary>
        <span>{name}</span>
        <span className={look.mute}>{says}</span>
        <Icon name="chevron-right" size={18} weight={2} />
      </summary>
      <div>{children}</div>
    </details>
  );
}
