'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useRef, type ReactNode } from 'react';
import { callTo } from '@/lib/phone';
import type { Contact } from '@/lib/tenant-portal';
import look from '../look/look.module.css';
import { ToastProvider } from '../ui/Toast';
import { AccountMenu } from './AccountMenu';
import { EmailNotices } from './EmailNotices';
import focus from './focus.module.css';
import { Icon } from './Icons';
import { TENANT, tenantBack, tenantTitle } from './nav';
import { RoleNotice } from './RoleNotice';
import { useSection } from './section';
import styles from './tenant-shell.module.css';
import { Count } from './waiting';

/** One bar above a tenant's pages. Home leads to all the others, and they lead back to it. */
export function TenantShell({
  children,
  initials,
  name,
  home,
  manager,
  unread = 0,
  emailNotices,
  several,
}: {
  children: ReactNode;
  initials: string;
  name?: string;
  /** What their home is called. */
  home?: string;
  manager?: Pick<Contact, 'name' | 'phone'>;
  /** How many conversations they haven't read. */
  unread?: number;
  /** Whether they get emails about rent, repairs and their lease. */
  emailNotices?: boolean;
  /** They have other accounts to go to. */
  several?: boolean;
}) {
  const pathname = usePathname() ?? '';
  const title = tenantTitle(pathname);
  const bar = useRef<HTMLElement>(null);
  useSection(pathname);
  // What just happened is said once. A phone loads the page again by itself, days later.
  useEffect(() => {
    const url = new URL(window.location.href);
    const said = url.searchParams.get('notice');
    if (!said || said === 'role') return;
    url.searchParams.delete('notice');
    window.history.replaceState(window.history.state, '', url);
  }, []);
  // A line under the bar only where something has gone under it.
  useEffect(() => {
    const mark = () => bar.current?.toggleAttribute('data-over', window.scrollY > 0);
    mark();
    window.addEventListener('scroll', mark, { passive: true });
    return () => window.removeEventListener('scroll', mark);
  }, []);

  return (
    <ToastProvider offset="tabbar">
      <a className={focus.skip} href="#tenant-main">
        Skip to main content
      </a>
      <div className={`${focus.scope} ${styles.shell}`}>
        <header className={styles.bar} ref={bar}>
          {title && (
            <a
              className={`${look.ghost} ${styles.back}`}
              href={tenantBack(pathname)}
              aria-label="Back"
            >
              <Icon name="left" size={22} weight={2} />
            </a>
          )}
          <h1>{title ?? home ?? 'Home'}</h1>
          {!title && (
            <>
              {manager?.phone && (
                <a
                  className={look.ghost}
                  href={callTo(manager.phone)}
                  aria-label={`Call ${manager.name}`}
                >
                  <Icon name="phone" size={20} />
                </a>
              )}
              {manager && (
                <a className={`${look.ghost} ${styles.inbox}`} href={TENANT.messages}>
                  <Icon name="mail" size={20} />
                  <span className="sr-only">Messages </span>
                  <Count count={unread} what="unread" />
                </a>
              )}
              <AccountMenu initials={initials} name={name} several={several}>
                {emailNotices !== undefined && <EmailNotices on={emailNotices} />}
              </AccountMenu>
            </>
          )}
        </header>
        <main className={styles.main} id="tenant-main" tabIndex={-1}>
          <RoleNotice role="tenant" />
          {children}
        </main>
      </div>
    </ToastProvider>
  );
}
