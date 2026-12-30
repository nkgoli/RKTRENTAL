import type { ReactNode } from 'react';
import { landlordHref } from '@/lib/listings/core';
import type { Landlord } from '@/lib/listings/offered';
import { Mark } from '../company/Logo';
import { Icon } from '../shell/Icons';
import styles from './rent.module.css';

/** Around every page that everybody can open. It belongs to the landlord, not to the app. */
export function Frame({
  landlord,
  bare = false,
  children,
}: {
  landlord: Landlord;
  /** The page has their name in its heading. */
  bare?: boolean;
  children: ReactNode;
}) {
  const home = landlordHref(landlord.slug);
  return (
    <div className={styles.page}>
      {!bare && (
        <header className={styles.bar}>
          <a href={home}>
            <Mark company={landlord} />
          </a>
          <a href={home}>All homes</a>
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
