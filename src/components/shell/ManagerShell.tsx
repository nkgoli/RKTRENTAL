'use client';

import { usePathname } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { HomeArt } from '../art/HomeArt';
import { areaHue, hueOf } from '../art/hues';
import { cx } from '../ui/cx';
import { Dots } from '../ui/Dots';
import { PageFinder } from './PageFinder';
import { AccountMenu } from './AccountMenu';
import { Icon } from './Icons';
import { PageHeaderContext, type PageHeaderConfig } from './PageHeader';
import { activeMobileTab, findManagerItem, isItemActive, managerNav, mobileTabs } from './nav';
import { ToastProvider } from '../ui/Toast';
import { RoleNotice } from './RoleNotice';
import { signOutAction } from '@/app/(auth)/sign-out/actions';
import focus from './focus.module.css';

export type ManagerUser = { name: string; role: string; initials: string };

const defaultUser: ManagerUser = { name: 'Jordan Mills', role: 'Property manager', initials: 'JM' };

export function ManagerShell({
  children,
  user = defaultUser,
}: {
  children: ReactNode;
  user?: ManagerUser;
}) {
  const pathname = usePathname() ?? '';
  const workspaceRoute =
    (/^\/properties\/[^/]+(?:\/|$)/.test(pathname) &&
      pathname !== '/properties/new' &&
      !pathname.endsWith('/edit')) ||
    pathname === '/roi-analysis' ||
    pathname === '/leases/new';
  const [finding, setFinding] = useState(false);
  const current = findManagerItem(pathname);
  const [override, setOverride] = useState<PageHeaderConfig | null>(null);
  const title =
    override?.title ?? (current ? (current.item.title ?? current.item.label) : 'RocketRental');
  const actions = override?.actions ?? current?.item.actions;
  const meta = override?.meta;
  const back = override?.back;
  const home = override?.home;
  const mobileTab = activeMobileTab(pathname);

  return (
    <ToastProvider>
      <a className={focus.skip} href="#main-content">
        Skip to main content
      </a>
      <div className={cx('app', focus.scope)}>
        <aside className="sidebar" id="manager-sidebar">
          <div className="sidebar-head">
            <a className="brand" href="/dashboard">
              <Icon name="brand" /> RocketRental
            </a>
          </div>
          <button
            className="find-page"
            type="button"
            aria-haspopup="dialog"
            onClick={() => setFinding(true)}
          >
            <Icon name="search" />
            Find a page
          </button>
          <nav className="nav" aria-label="Main">
            {managerNav.map((group) => {
              const items = group.items.filter((item) => !item.hidden);
              if (items.length === 0 || group.pinned) return null;
              return (
                <div className="nav-section" key={group.label}>
                  {!group.hideLabel && <p className="nav-label">{group.label}</p>}
                  {items.map((item) => {
                    const active = isItemActive(pathname, item);
                    return (
                      <a
                        key={item.href}
                        href={item.href}
                        className={cx(active && 'active')}
                        data-hue={areaHue(item.icon)}
                        aria-current={active ? 'page' : undefined}
                      >
                        <Icon name={item.icon} />
                        {item.label}
                      </a>
                    );
                  })}
                </div>
              );
            })}
          </nav>
          <div className="sidebar-foot">
            {managerNav
              .filter((group) => group.pinned)
              .flatMap((group) => group.items.filter((item) => !item.hidden))
              .map((item) => {
                const active = isItemActive(pathname, item);
                return (
                  <a
                    key={item.href}
                    href={item.href}
                    className={cx('sidebar-integrations', active && 'active')}
                    data-hue={areaHue(item.icon)}
                    aria-current={active ? 'page' : undefined}
                  >
                    <Icon name={item.icon} />
                    <span>{item.label}</span>
                  </a>
                );
              })}
            <a
              href="/notifications"
              className={cx(
                'sidebar-integrations',
                pathname.startsWith('/notifications') && 'active',
              )}
              data-hue={areaHue('bell')}
              aria-current={pathname.startsWith('/notifications') ? 'page' : undefined}
            >
              <Icon name="bell" />
              Reminders
            </a>
            <div className="sidebar-account">
              <span aria-hidden="true" className="avatar" data-hue={hueOf(user.initials)}>
                {user.initials}
              </span>
              <span className="sidebar-user">
                <strong>{user.name}</strong>
                <span hidden> · </span>
                <small>{user.role}</small>
              </span>
              <form action={signOutAction}>
                <button
                  type="submit"
                  className="sidebar-signout"
                  aria-label="Sign out"
                  title="Sign out"
                >
                  <Icon name="sign-out" />
                </button>
              </form>
            </div>
          </div>
        </aside>
        <header className="appbar">
          <a className="brand" href="/dashboard">
            <Icon name="brand" /> RocketRental
          </a>
          <div className="appbar-actions">
            <button
              className="appbar-icon"
              aria-label="Find a page"
              type="button"
              aria-haspopup="dialog"
              onClick={() => setFinding(true)}
            >
              <Icon name="search" />
            </button>
            <a
              className={cx('appbar-icon', pathname.startsWith('/notifications') && 'active')}
              href="/notifications"
              aria-label="Reminders"
              aria-current={pathname.startsWith('/notifications') ? 'page' : undefined}
            >
              <Icon name="bell" />
            </a>
            <AccountMenu initials={user.initials} name={user.name} description={user.role} />
          </div>
        </header>
        {finding && <PageFinder close={() => setFinding(false)} />}
        <main
          className="main"
          id="main-content"
          tabIndex={-1}
          data-hue={areaHue(current?.item.icon)}
        >
          <header
            className={cx('topbar', workspaceRoute && focus.workspaceTopbar, meta && 'topbar-meta')}
          >
            {!workspaceRoute && (
              <div className="topbar-head">
                <span
                  className="topbar-tile"
                  data-home={home ? '' : undefined}
                  key={home?.seed ?? current?.item.href}
                  aria-hidden="true"
                >
                  {home ? <HomeArt {...home} /> : <Icon name={current?.item.icon ?? 'home'} />}
                </span>
                <div>
                  {back && (
                    <p className="eyebrow">
                      <a className="topbar-back" href={back.href}>
                        <Icon name="arrow-left" />
                        {back.label}
                      </a>
                    </p>
                  )}
                  <h1>
                    <Dots items={title} />
                  </h1>
                  {/* Reserve the viewer-local date line while the greeting hydrates. */}
                  {(meta || pathname === '/dashboard') && (
                    <p className={cx('topbar-sub', pathname === '/dashboard' && focus.homeMeta)}>
                      {meta && <Dots items={meta} />}
                    </p>
                  )}
                </div>
              </div>
            )}
            {!workspaceRoute && actions?.length ? (
              <div className="topbar-actions">
                {actions.map((a) => (
                  <a
                    key={a.label}
                    className={cx('btn', a.primary ? 'btn-primary' : 'btn-secondary')}
                    href={a.href}
                  >
                    {a.icon && <Icon name={a.icon} />}
                    {a.label}
                  </a>
                ))}
              </div>
            ) : null}
          </header>
          <div className="page">
            <RoleNotice role="manager" />
            <PageHeaderContext.Provider value={setOverride}>{children}</PageHeaderContext.Provider>
          </div>
        </main>
        <nav className="tabbar manager-tabbar" aria-label="Sections">
          {mobileTabs.map((tab) => {
            const active = tab.href === mobileTab;
            return (
              <a
                key={tab.href}
                href={tab.href}
                className={cx(active && 'active')}
                // Highlight the Sections tab for nested tools without claiming the index is current.
                aria-current={active ? (pathname === tab.href ? 'page' : 'true') : undefined}
                data-hue={areaHue(tab.icon)}
              >
                <Icon name={tab.icon} />
                <span>{tab.label}</span>
              </a>
            );
          })}
        </nav>
      </div>
    </ToastProvider>
  );
}
