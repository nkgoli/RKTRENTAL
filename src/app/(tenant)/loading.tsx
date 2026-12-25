import look from '@/components/look/look.module.css';
import styles from './tenant.module.css';

export default function Loading() {
  return (
    <div className={styles.waits} role="status" aria-busy="true">
      <span className="sr-only">Loading page…</span>
      <div className={look.wait} />
      <div className={look.wait} />
      <div className={look.wait} />
    </div>
  );
}
