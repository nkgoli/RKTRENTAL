import { Fragment, type ReactNode } from 'react';
import { cx } from './cx';
import styles from './Dots.module.css';

/**
 * Short facts with dots between them: "Maple Court · Unit 4B · $1,850". Where the line wraps, no dot
 * is left at its end or at the start of the next one, and a fact moves down as a whole. With `lines`
 * they stand below each other on all but phones, as in the cell of a table.
 */
export function Dots({ items, lines }: { items: ReactNode[] | string; lines?: boolean }) {
  const facts = [items]
    .flat()
    .flatMap((item) => (typeof item === 'string' ? item.split(' · ') : [item]))
    .filter(Boolean);
  if (facts.length < 2) return <>{facts[0]}</>;
  return (
    <span className={cx(styles.dots, lines && styles.lines)}>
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
