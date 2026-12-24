import Link from 'next/link';

const TABS = [
  { id: 'tenants', label: 'Tenants', href: '/tenants?view=directory' },
  { id: 'status', label: 'Status', href: '/tenants?view=status' },
] as const;
type Tab = (typeof TABS)[number]['id'];

/** Who rents in a portfolio, and what they still have to set up. */
export function PeopleTabs({
  current,
  hrefs = {},
}: {
  current: Tab;
  /** Links that keep a search or a filter. */
  hrefs?: Partial<Record<Tab, string>>;
}) {
  return (
    <nav className="tabs" aria-label="Tenants">
      {TABS.map(({ id, label, href }) => (
        <Link
          key={id}
          href={hrefs[id] ?? href}
          aria-current={id === current ? 'page' : undefined}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}
