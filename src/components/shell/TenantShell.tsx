'use client';

import { usePathname } from 'next/navigation';
import type { ComponentProps, ReactNode } from 'react';
import type { Hue } from '../art/hues';
import { cx } from '../ui/cx';
import { Icon } from './Icons';
import { AccountMenu } from './AccountMenu';
import { EmailNotices } from './EmailNotices';
import { findTenantTab, isActive, tenantTabs } from './nav';
import { ToastProvider } from '../ui/Toast';
import { RoleNotice } from './RoleNotice';
import focus from './focus.module.css';
import styles from './tenant-shell.module.css';

/** Each tab in the colour the rest of the app gives the same thing. */
const LOOKS: Record<string, [icon: ComponentProps<typeof Icon>['name'], hue: Hue]> = {
  '/home': ['home', 'coral'],
  '/pay': ['payments', 'mint'],
  '/lease': ['leases', 'blue'],
  '/repairs': ['maintenance', 'sun'],
};

export function TenantShell({
  children,
  initials = 'AR',
  name,
  premises,
  emailNotices,
}: {
  children: ReactNode;
  initials?: string;
  name?: string;
  premises?: string;
  /** Whether they get emails about rent, repairs and their lease. */
  emailNotices?: boolean;
}) {
  const pathname = usePathname() ?? '';
  const current = findTenantTab(pathname);
  const tabs = tenantTabs.map(({ href, label }) => {
    const [icon, hue] = LOOKS[href];
    const active = isActive(pathname, href);
    return (
      <a
        key={href}
        href={href}
        data-hue={hue}
        className={cx(active && 'active')}
        aria-current={active ? 'page' : undefined}
      >
        <Icon name={icon} />
        {label}
      </a>
    );
  });

  return (
    <ToastProvider offset="tabbar">
      <a className={focus.skip} href="#tenant-main">
        Skip to main content
      </a>
      <div
        className={`phone ${focus.scope} ${styles.shell}`}
        data-hue={current && LOOKS[current.href][1]}
      >
        <header className={`phone-top ${styles.header}`}>
          <a className="brand-mark" href="/home" aria-label="RocketRental home">
            <Icon name="brand" />
          </a>
          <span className={styles.wordmark}>RocketRental</span>
          <span className="title">{current?.label ?? 'RocketRental'}</span>
          <nav className={styles.topTabs} aria-label="Tenant desktop">
            {tabs}
          </nav>
          <AccountMenu initials={initials} name={name} description={premises}>
            {emailNotices !== undefined && <EmailNotices on={emailNotices} />}
          </AccountMenu>
        </header>
        <main className={`phone-body ${styles.body}`} id="tenant-main" tabIndex={-1}>
          <RoleNotice role="tenant" />
          {children}
        </main>
        <nav className={`tabbar ${styles.navigation}`} aria-label="Tenant">
          {tabs}
        </nav>
      </div>
    </ToastProvider>
  );
}
