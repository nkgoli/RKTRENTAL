import type { ReactNode } from 'react';
import { Brand } from '@/components/company/Logo';
import { Icon } from '@/components/shell/Icons';
import type { Company } from '@/lib/company/core';
import styles from './auth.module.css';

/** The card every signed-out screen puts its one form in. */
export function AuthCard({
  title,
  description,
  company,
  children,
}: {
  title: string;
  description?: string;
  /** Whoever asked them here. */
  company?: Company;
  children: ReactNode;
}) {
  return (
    <main className={styles.page}>
      <section className={styles.card} aria-labelledby="auth-title">
        <div className={styles.brand}>
          <Brand company={company}>
            <span className={styles.brandMark} aria-hidden="true">
              <Icon name="brand" />
            </span>
            RocketRental
          </Brand>
        </div>
        <h1 id="auth-title">{title}</h1>
        {description && <p className={styles.description}>{description}</p>}
        <div className={styles.cardBody}>{children}</div>
      </section>
    </main>
  );
}
