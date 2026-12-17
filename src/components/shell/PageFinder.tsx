'use client';

import { useState } from 'react';
import { Dialog } from '../ui/Dialog';
import { Icon } from './Icons';
import { managerNav, type ManagerNavItem } from './nav';

const destinations: ManagerNavItem[] = [
  ...managerNav.flatMap((group) => group.items.filter((item) => !item.hidden)),
  { label: 'Payment reminders', href: '/notifications', icon: 'bell' },
  { label: 'Portfolio returns', href: '/returns', icon: 'returns' },
  { label: 'Application invitations', href: '/applications/invitations', icon: 'applications' },
  { label: 'Lease templates', href: '/leases/templates', icon: 'leases' },
  { label: 'New repair request', href: '/maintenance/new', icon: 'maintenance' },
  { label: 'Add property', href: '/properties/new', icon: 'properties' },
  { label: 'New lease', href: '/leases/new', icon: 'leases' },
];

/** Search only manager destinations. Never send keystrokes or load customer records. */
export function PageFinder({ close }: { close: () => void }) {
  const [query, setQuery] = useState('');
  const matches = destinations.filter(({ label, href, title }) =>
    query
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .every((word) => [label, href, title].join(' ').toLowerCase().includes(word)),
  );
  return (
    <Dialog open onClose={close} title="Find a page" size="sm" className="page-finder">
      <div className="search">
        <Icon name="search" />
        <input
          aria-label="Filter pages"
          placeholder="Try tenants, templates or repairs"
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            const first = event.currentTarget.closest('dialog')?.querySelector('a');
            if (event.key === 'Enter') first?.click();
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              first?.focus();
            }
          }}
        />
      </div>
      <p role="status" className="muted">
        {matches.length
          ? matches.length === 1
            ? '1 page'
            : matches.length + ' pages'
          : 'No matches. Try a shorter search.'}
      </p>
      <ul>
        {matches.map((item) => (
          <li key={item.href}>
            <a href={item.href}>
              <Icon name={item.icon} />
              {item.label}
              <Icon name="chevron-right" />
            </a>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
