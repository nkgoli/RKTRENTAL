import styles from '@/components/rent/rent.module.css';

/** An empty page for a moment: these belong to a landlord, so the app's own name isn't on it. */
export default function Loading() {
  return (
    <main className={styles.page}>
      <p className="sr-only" role="status">
        Loading page
      </p>
    </main>
  );
}
