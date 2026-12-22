import Link from 'next/link';
import styles from './tenants.module.css';

const TABS = [
  { id: 'tenants', label: 'Tenants', href: '/tenants?view=directory' },
  { id: 'status', label: 'Status', href: '/tenants?view=status' },
  { id: 'owners', label: 'Owners', href: '/owners' },
] as const;
type Tab = (typeof TABS)[number]['id'];

/** The people in a portfolio: who rents in it, what they still have to set up, and who owns it. */
export function PeopleTabs({
  current,
  hrefs = {},
}: {
  current: Tab;
  /** Links that keep a search or a filter. */
  hrefs?: Partial<Record<Tab, string>>;
}) {
  return (
    <nav className={styles.tabs} aria-label="People">
      {TABS.map(({ id, label, href }) => (
        <Link
          key={id}
          href={hrefs[id] ?? href}
          aria-current={id === current ? 'page' : undefined}
          className={id === current ? styles.selectedTab : undefined}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}
