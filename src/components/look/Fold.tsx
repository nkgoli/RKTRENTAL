'use client';

import { useCallback, useRef, type ReactNode } from 'react';
import { Icon } from '../shell/Icons';
import { useAsked } from '../shell/section';
import styles from './fold.module.css';
import look from './look.module.css';

/** A row that opens. An address that names it opens it too. */
export function Fold({
  id,
  name,
  says,
  children,
}: {
  id: string;
  name: string;
  says: ReactNode;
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
