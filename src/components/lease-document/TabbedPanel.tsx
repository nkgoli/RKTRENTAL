'use client';

import { useId, type ReactNode } from 'react';
import styles from './workspace.module.css';

/** The side panel of an editor, one tab at a time. */
export function TabbedPanel<K extends string>({
  label,
  tabs,
  tab,
  onTab,
  children,
}: {
  label: string;
  tabs: readonly (readonly [K, ReactNode])[];
  tab: K;
  onTab: (tab: K) => void;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <>
      <div className={styles.segments} role="tablist" aria-label={label}>
        {tabs.map(([key, text], index) => (
          <button
            key={key}
            id={`${id}-${key}`}
            type="button"
            role="tab"
            aria-selected={tab === key}
            aria-controls={`${id}-panel`}
            tabIndex={tab === key ? 0 : -1}
            onClick={() => onTab(key)}
            onKeyDown={(event) => {
              const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
              if (!step) return;
              event.preventDefault();
              const [next] = tabs[(index + step + tabs.length) % tabs.length];
              onTab(next);
              document.getElementById(`${id}-${next}`)?.focus();
            }}
          >
            {text}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${tab}`}>
        {children}
      </div>
    </>
  );
}
