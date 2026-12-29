'use client';

import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { leads, mayOpen, type Member } from '@/lib/auth/areas';
import type { OwnDetails } from '@/lib/auth/own-details';
import { cx } from '../ui/cx';
import { Dots } from '../ui/Dots';
import { ToastProvider } from '../ui/Toast';
import { AccountMenu } from './AccountMenu';
import { AddMenu } from './AddMenu';
import { EmailNotices } from './EmailNotices';
import { Finder } from './Finder';
import focus from './focus.module.css';
import { Icon } from './Icons';
import { MemberContext, useMember } from './member';
import { findManagerPage, forWhom, pagesIn, placeOf, placesOf, type Place } from './nav';
import { PageHeaderContext, type PageHeaderConfig } from './PageHeader';
import { RoleNotice } from './RoleNotice';
import { useSection } from './section';
import styles from './shell.module.css';
import { Count, WaitingContext } from './waiting';

export type ManagerUser = Partial<Member> & {
  name: string;
  email: string;
  initials: string;
  details?: OwnDetails;
  /** Whether they get the emails that go out by themselves. */
  emailNotices?: boolean;
  several?: boolean;
};

const INBOX = '/inbox';
const defaultUser: ManagerUser = { name: 'Jordan Mills', email: '', initials: 'JM' };

/** Pages that head themselves inside the frame of the others. */
const headsItself = (pathname: string) =>
  (/^\/properties\/[^/]+(?:\/|$)/.test(pathname) &&
    !/^\/properties\/(?:new|archived)$/.test(pathname) &&
    !pathname.endsWith('/edit')) ||
  pathname === '/roi-analysis' ||
  pathname === '/leases/new' ||
  pathname.startsWith('/leases/templates/');

export function ManagerShell({
  children,
  user = defaultUser,
  waiting,
  unread,
}: {
  children: ReactNode;
  user?: ManagerUser;
  /** How much waits on Today, once that is known. A page that knows better says so. */
  waiting?: ReactNode;
  /** How many conversations with tenants do. */
  unread?: ReactNode;
}) {
  const pathname = usePathname() ?? '';
  const { role = 'MANAGER', areas } = user;
  const who = useMemo((): Member => ({ role, areas }), [role, areas]);
  const places = placesOf(who);
  const page = findManagerPage(pathname);
  // The messages have a button of their own beside the places.
  const writing = page?.href === INBOX;
  const place = writing ? undefined : placeOf(pathname, places);
  const [finding, setFinding] = useState(false);
  const [override, setOverride] = useState<PageHeaderConfig | null>(null);
  const [counted, setCounted] = useState<number | null>(null);
  const shut = useCallback(() => setFinding(false), []);
  useSection(pathname);

  useEffect(() => {
    const open = (event: KeyboardEvent) => {
      const { key, target } = event;
      const typing =
        target instanceof HTMLElement &&
        (target.isContentEditable || target.matches('input, textarea, select'));
      const command = (event.metaKey || event.ctrlKey) && key.toLowerCase() === 'k';
      const slash = key === '/' && !typing && !event.metaKey && !event.ctrlKey && !event.altKey;
      if (event.defaultPrevented || !(command || slash) || document.querySelector('dialog[open]'))
        return;
      event.preventDefault();
      setFinding(true);
    };
    document.addEventListener('keydown', open);
    return () => document.removeEventListener('keydown', open);
  }, []);

  const current = ({ key, href }: Place) =>
    key === place?.key ? (pathname === href ? 'page' : 'true') : undefined;
  const count = counted === null ? waiting : <Count count={counted} />;
  const find = (
    <button
      type="button"
      className={styles.find}
      aria-haspopup="dialog"
      aria-keyshortcuts="/"
      onClick={() => setFinding(true)}
    >
      <Icon name="search" size={18} />
      <span>Find</span>
      <kbd aria-hidden="true">/</kbd>
    </button>
  );
  const tab = (one: Place) => (
    <a key={one.key} href={one.href} aria-current={current(one)}>
      <Icon name={one.icon} size={22} />
      {one.label}
      {one.key === 'today' && count}
    </a>
  );

  const notice = <RoleNotice role={role === 'HELPER' ? 'helper' : 'manager'} />;

  return (
    <MemberContext.Provider value={who}>
      <ToastProvider offset="tabbar">
        <a className={focus.skip} href="#main-content">
          Skip to main content
        </a>
        <div className={cx(styles.app, focus.scope)}>
          <header className={styles.bar}>
            <a className={styles.mark} href="/dashboard" aria-label="RocketRental">
              <Icon name="brand" size={32} />
            </a>
            <nav className={styles.places} aria-label="Main">
              {places.map((one) => (
                <a key={one.key} href={one.href} aria-current={current(one)}>
                  {one.label}
                  {one.key === 'today' && count}
                </a>
              ))}
            </nav>
            {find}
            {mayOpen(who, INBOX) && (
              <a
                className={styles.inbox}
                href={INBOX}
                title="Messages"
                aria-current={writing ? 'page' : undefined}
              >
                <Icon name="mail" size={22} />
                <span className="sr-only">Messages </span>
                {/* The page itself says which. */}
                {!writing && unread}
              </a>
            )}
            <AddMenu />
            <AccountMenu
              initials={user.initials}
              name={user.name}
              description={user.details?.company || user.email}
              links={pagesIn('account', who)}
              details={user.details}
              email={user.email}
              several={user.several}
            >
              {user.emailNotices !== undefined && <EmailNotices on={user.emailNotices} />}
            </AccountMenu>
          </header>
          {finding && <Finder close={shut} />}
          <main className={styles.main} id="main-content" tabIndex={-1}>
            <PageHeaderContext.Provider value={setOverride}>
              {page?.whole && page.href === pathname ? (
                <WaitingContext.Provider value={setCounted}>
                  {notice}
                  {children}
                </WaitingContext.Provider>
              ) : (
                <>
                  {!headsItself(pathname) && (
                    <Heading
                      {...override}
                      title={override?.title ?? page?.title ?? page?.label ?? 'RocketRental'}
                      back={
                        override?.back && leads(who, override.back.href)
                          ? override.back
                          : place?.href === pathname
                            ? undefined
                            : place
                      }
                      actions={override?.actions ?? page?.actions}
                    />
                  )}
                  <div className={cx('page', headsItself(pathname) && styles.alone)}>
                    {notice}
                    {children}
                  </div>
                </>
              )}
            </PageHeaderContext.Provider>
          </main>
          <nav className={styles.tabs} aria-label="Tabs">
            {places.slice(0, 2).map(tab)}
            <AddMenu phone />
            {places.slice(2).map(tab)}
          </nav>
        </div>
      </ToastProvider>
    </MemberContext.Provider>
  );
}

/** The way back, what the page is, and what can be done on it. */
function Heading({ title, meta, back, actions: all = [] }: PageHeaderConfig & { title: string }) {
  const actions = forWhom(useMember(), all);
  return (
    <header className="topbar">
      <div className="topbar-head">
        {back && (
          <a className="topbar-back" href={back.href}>
            <Icon name="left" />
            {back.label}
          </a>
        )}
        <h1>
          <Dots items={title} />
        </h1>
        {meta && (
          <p className="topbar-sub">
            <Dots items={meta} />
          </p>
        )}
      </div>
      {actions.length > 0 && (
        <div className="topbar-actions">
          {actions.map(({ label, href, primary, icon }) => (
            <a
              key={label}
              className={cx('btn', primary ? 'btn-primary' : 'btn-secondary')}
              href={href}
            >
              {icon && <Icon name={icon} />}
              {label}
            </a>
          ))}
        </div>
      )}
    </header>
  );
}
