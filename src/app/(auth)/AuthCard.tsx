import type { ReactNode } from 'react';
import { NightStreet } from '@/components/art/NightStreet';
import { Icon } from '@/components/shell/Icons';
import styles from './auth.module.css';

/** The card every signed-out screen puts its one form in, over a street of homes at night. */
export function AuthCard({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <main className={styles.page}>
      <NightStreet />
      <section className={styles.card} aria-labelledby="auth-title">
        <div className={styles.brand} aria-label="RocketRental">
          <span className={styles.brandMark} aria-hidden="true">
            <Icon name="brand" />
          </span>
          RocketRental
        </div>
        <h1 id="auth-title">{title}</h1>
        {description && <p className={styles.description}>{description}</p>}
        <div className={styles.cardBody}>{children}</div>
      </section>
    </main>
  );
}
