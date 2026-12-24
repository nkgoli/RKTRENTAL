import { Fragment, type ReactNode } from 'react';
import styles from './Dots.module.css';

/**
 * Short facts with dots between them: "Maple Court · Unit 4B · $1,850". Where the line wraps, no dot
 * is left at its end or at the start of the next one, and a fact moves down as a whole.
 */
export function Dots({ items }: { items: ReactNode[] | string }) {
  const facts = [items]
    .flat()
    .flatMap((item) => (typeof item === 'string' ? item.split(' · ') : [item]))
    .filter(Boolean);
  if (facts.length < 2) return <>{facts}</>;
  return (
    <span className={styles.dots}>
      <span>
        {facts.map((fact, index) => (
          <Fragment key={index}>
            {/* This space keeps the words apart when they are copied or read aloud. */}
            {index > 0 && ' '}
            <span>
              {index > 0 && <i>· </i>}
              {fact}
            </span>
          </Fragment>
        ))}
      </span>
    </span>
  );
}
