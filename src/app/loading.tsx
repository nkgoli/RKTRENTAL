import { Icon } from '@/components/shell/Icons';
import { cx } from '@/components/ui/cx';
import styles from './(auth)/auth.module.css';

/** Between two frames, as after signing in: there is no page yet to show the outline of. */
export default function Loading() {
  return (
    <main className={styles.page}>
      <div
        className={cx(styles.brand, styles.waiting)}
        role="status"
        aria-label="Loading page"
        aria-busy="true"
      >
        <span className={styles.brandMark} aria-hidden="true">
          <Icon name="brand" />
        </span>
        RocketRental
      </div>
    </main>
  );
}
