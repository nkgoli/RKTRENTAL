import { EmptyState } from '@/components/RouteStates';
import styles from '@/components/rent/rent.module.css';

/** For somebody who only looks for a home: nothing here is for them to sign in to. */
export default function NotFound() {
  return (
    <main className={styles.page}>
      <EmptyState headingLevel={1} title="Page not found" />
    </main>
  );
}
