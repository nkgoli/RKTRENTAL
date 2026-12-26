import type { ReactNode } from 'react';
import { landlordHref } from '@/lib/listings/core';
import type { Landlord } from '@/lib/listings/offered';
import { Icon } from '../shell/Icons';
import styles from './rent.module.css';

/** Around every page that everybody can open. It belongs to the landlord, not to the app. */
export function Frame({
  landlord: { name, slug },
  bare = false,
  children,
}: {
  landlord: Landlord;
  /** The page has their name in its heading. */
  bare?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={styles.page}>
      {!bare && (
        <header className={styles.bar}>
          <a href={landlordHref(slug)}>{name}</a>
          <a href={landlordHref(slug)}>All homes</a>
        </header>
      )}
      <main>{children}</main>
      <footer className={styles.foot}>
        <Icon name="brand" size={20} />
        RocketRental
      </footer>
    </div>
  );
}
