import Link from 'next/link';
import { WayTo } from './shell/WayTo';
import { cx } from './ui/cx';
import styles from './route-states.module.css';

/**
 * One empty state, two sizes: `page` (title, button) for list no-match views and `inline` (a muted
 * sentence with an optional link) for sections inside cards, kanban columns and empty groups.
 */
export function EmptyState({
  title,
  description,
  action,
  href,
  also,
  eyebrow,
  variant = 'secondary',
  headingLevel = 2,
  size = 'page',
}: {
  title: string;
  description?: string;
  action?: string;
  href?: string;
  /** A second way, for whoever may go the first. */
  also?: { action: string; href: string };
  eyebrow?: string;
  variant?: 'primary' | 'secondary';
  headingLevel?: 1 | 2 | 3;
  size?: 'page' | 'inline';
}) {
  if (size === 'inline') {
    return (
      <p className={styles.inline}>
        <span>{title}</span>
        {description && <span className="muted"> {description}</span>}
        {action && href && (
          <WayTo page={href}>
            {' '}
            <Link href={href}>{action} →</Link>
          </WayTo>
        )}
      </p>
    );
  }
  const Heading = headingLevel === 1 ? 'h1' : headingLevel === 3 ? 'h3' : 'h2';
  // The router would change the address without a word, and what waits for `#upload` would stay shut.
  const Way = href?.startsWith('#') ? 'a' : Link;

  return (
    <section className={styles.empty}>
      {eyebrow && <p className={styles.eyebrow}>{eyebrow}</p>}
      <Heading>{title}</Heading>
      {description && <p>{description}</p>}
      {action && href && (
        <WayTo page={href}>
          <div className={styles.actions}>
            <Way className={`btn btn-${variant}`} href={href}>
              {action}
            </Way>
            {also && (
              <Link className="btn btn-secondary" href={also.href}>
                {also.action}
              </Link>
            )}
          </div>
        </WayTo>
      )}
    </section>
  );
}

/**
 * Content-area skeleton. The page header stays in place (it is rendered by the shell), so only
 * the content shimmers, shaped like the destination: a KPI row and rows for lists, a hero and
 * two cards for detail pages, a tab strip plus a chart block for analysis.
 */
export function LoadingState({ variant = 'list' }: { variant?: 'list' | 'detail' | 'analysis' }) {
  return (
    <div
      className={cx(styles.loading, styles[variant])}
      role="status"
      aria-live="polite"
      aria-label="Loading page"
      aria-busy="true"
    >
      <span className={styles.srOnly}>Loading page…</span>
      {variant === 'analysis' && <div className={styles.tabs} aria-hidden="true" />}
      {variant !== 'detail' && (
        <div className={styles.grid} aria-hidden="true">
          <div className={styles.tile} />
          <div className={styles.tile} />
          <div className={styles.tile} />
          {variant === 'analysis' && <div className={styles.tile} />}
        </div>
      )}
      <div className={cx(styles.hero, variant === 'analysis' && styles.chart)} aria-hidden="true">
        <div className={styles.lineShort} />
        <div className={styles.lineLong} />
        <div className={styles.lineMedium} />
        {variant === 'list' && (
          <>
            <div className={styles.lineLong} />
            <div className={styles.lineMedium} />
            <div className={styles.lineLong} />
          </>
        )}
      </div>
      {variant === 'detail' && (
        <div className={styles.grid2} aria-hidden="true">
          <div className={styles.hero}>
            <div className={styles.lineShort} />
            <div className={styles.lineLong} />
          </div>
          <div className={styles.hero}>
            <div className={styles.lineShort} />
            <div className={styles.lineMedium} />
          </div>
        </div>
      )}
    </div>
  );
}
