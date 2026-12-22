// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ManagerShell } from '@/components/shell/ManagerShell';
import { managerNav } from '@/components/shell/nav';

let pathname = '/dashboard';
vi.mock('next/navigation', () => ({ usePathname: () => pathname }));
vi.mock('@/app/(auth)/sign-out/actions', () => ({ signOutAction: vi.fn() }));

beforeEach(() => {
  pathname = '/dashboard';
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })) as unknown as typeof window.matchMedia;
});

afterEach(cleanup);

const ui = () => <ManagerShell>content</ManagerShell>;
const sidebar = () => document.getElementById('manager-sidebar')!;
const tabbar = () => screen.getByRole('navigation', { name: 'Sections' });

describe('ManagerShell phone navigation', () => {
  it('replaces the drawer with an app bar, reminders and the account menu', () => {
    render(ui());
    expect(screen.queryByRole('button', { name: 'Open menu' })).toBeNull();
    const bar = document.querySelector<HTMLElement>('.appbar')!;
    expect(within(bar).getByRole('link', { name: 'Reminders' }).getAttribute('href')).toBe(
      '/notifications',
    );
    expect(screen.getByRole('button', { name: 'Account menu · JM' })).toBeTruthy();
    expect(sidebar().getAttribute('role')).toBeNull();
    expect(document.getElementById('main-content')!.hasAttribute('inert')).toBe(false);
  });

  describe('Find a page', () => {
    beforeEach(() => {
      const modal = HTMLDialogElement.prototype;
      const { showModal, close } = modal;
      modal.showModal = function () {
        this.open = true;
      };
      modal.close = function () {
        this.open = false;
      };
      return () => {
        Object.assign(modal, { showModal, close });
      };
    });

    it.each([
      ['tenants', ['/tenants']],
      ['owners', ['/owners']],
      ['templates', ['/leases/templates']],
      ['repair', ['/maintenance', '/maintenance/new']],
      ['repairs', ['/maintenance', '/maintenance/new']],
      ['open repairs', ['/maintenance']],
      ['new repair', ['/maintenance/new']],
      ['rent roll', ['/payments']],
      ['check rent roll', ['/payments']],
      ['  Open   RENT roll ', ['/payments']],
      ['rent analysis', ['/rent-analysis']],
    ] as const)('shows the relevant destinations once for "%s"', (query, expected) => {
      render(ui());
      const appbar = within(document.querySelector<HTMLElement>('.appbar')!);
      fireEvent.click(appbar.getByRole('button', { name: 'Find a page' }));
      const finder = within(screen.getByRole('dialog'));
      const search = finder.getByRole('searchbox');
      fireEvent.change(search, { target: { value: query } });
      const links = finder.queryAllByRole('link');
      expect(links.map((link) => link.getAttribute('href'))).toEqual(expected);

      const activate = vi.fn((event: Event) => event.preventDefault());
      links[0].addEventListener('click', activate);
      fireEvent.keyDown(search, { key: 'Enter' });
      expect(activate).toHaveBeenCalledOnce();
    });

    it('handles no results and restores keyboard focus', () => {
      render(ui());
      const trigger = within(sidebar()).getByRole('button', { name: 'Find a page' });
      trigger.focus();
      fireEvent.click(trigger);
      const search = screen.getByRole('searchbox', {
        description: /Try tenants, templates or repairs/,
      });
      expect(document.activeElement).toBe(search);
      const all = within(screen.getByRole('dialog')).getAllByRole('link');
      expect(new Set(all.map((link) => link.getAttribute('href'))).size).toBe(all.length);
      fireEvent.change(search, { target: { value: 'zzz' } });
      expect(screen.getByText(/No matches/)).toBeTruthy();
      fireEvent.keyDown(search, { key: 'Enter' });
      expect(document.activeElement).toBe(search);
      fireEvent.change(search, { target: { value: 'template lease' } });
      fireEvent.keyDown(search, { key: 'ArrowDown' });
      expect(document.activeElement?.getAttribute('href')).toBe('/leases/templates');
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
      expect(document.activeElement).toBe(trigger);
    });
  });

  it('offers Home, Properties, People, Payments and Sections in the tab bar', () => {
    render(ui());
    const links = within(tabbar()).getAllByRole('link');
    expect(links.map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
      ['Home', '/dashboard'],
      ['Properties', '/properties'],
      ['People', '/tenants'],
      ['Payments', '/payments'],
      ['Sections', '/more'],
    ]);
    expect(within(tabbar()).getByRole('link', { name: 'Home' }).getAttribute('aria-current')).toBe(
      'page',
    );
  });

  it('marks Sections for tools reached from it without claiming to be the page', () => {
    for (const [path, current] of [
      ['/leases/abc', 'true'],
      ['/maintenance', 'true'],
      ['/more', 'page'],
    ] as const) {
      pathname = path;
      const { unmount } = render(ui());
      const more = within(tabbar()).getByRole('link', { name: 'Sections' });
      expect(more.classList.contains('active')).toBe(true);
      expect(more.getAttribute('aria-current')).toBe(current);
      expect(
        within(tabbar())
          .getAllByRole('link')
          .filter((l) => l.classList.contains('active')),
      ).toHaveLength(1);
      unmount();
    }
  });

  it('keeps a nested route on its own tab', () => {
    pathname = '/properties/maple/units/4b';
    render(ui());
    const active = within(tabbar())
      .getAllByRole('link')
      .filter((link) => link.classList.contains('active'));
    expect(active.map((link) => link.textContent)).toEqual(['Properties']);
  });

  it('does not intercept Escape or Tab', () => {
    render(ui());
    const ev = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    document.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(document.body);
  });
});
describe('ManagerShell navigation', () => {
  const visible = managerNav.flatMap((g) => g.items).filter((i) => !i.hidden);

  it('exposes distinct analysis entries without choosing a property', () => {
    render(ui());
    for (const [label, href] of [
      ['Returns & ROI', '/roi-analysis'],
      ['Rent analysis', '/rent-analysis'],
    ]) {
      const links = within(sidebar()).getAllByRole('link', { name: label });
      expect(links).toHaveLength(1);
      expect(links[0].getAttribute('href')).toBe(href);
    }
    // Returns and ROI are one workspace; portfolio returns is reached from it, not a rival entry.
    expect(within(sidebar()).queryByRole('link', { name: /^(Returns|ROI Analysis)$/ })).toBeNull();
  });

  it('updates the title and highlight on selection, return and legacy navigation', () => {
    const { rerender } = render(ui());
    for (const [path, title, activeCount] of [
      ['/rent-analysis', 'Rent analysis', 1],
      ['/rent-analysis/property-123', 'Rent analysis', 1],
      ['/roi-analysis', 'Returns & ROI', 1],
      ['/returns', 'Portfolio returns', 1],
      ['/rent-comps', 'Rent comps', 0],
      ['/rent-analysis', 'Rent analysis', 1],
    ] as const) {
      pathname = path;
      rerender(ui());
      if (path === '/roi-analysis') {
        // The ROI workspace owns its property-specific heading.
        expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
      } else {
        expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(title);
      }
      expect(sidebar().querySelectorAll('[aria-current="page"]')).toHaveLength(activeCount);
    }
  });

  it('keeps Returns & ROI current on portfolio returns', () => {
    pathname = '/returns';
    render(ui());
    const active = Array.from(sidebar().querySelectorAll('a.active'));
    expect(active.map((a) => a.textContent)).toEqual(['Returns & ROI']);
    expect(active[0].getAttribute('href')).toBe('/roi-analysis');
  });

  it('hides Rent comps from the sidebar', () => {
    render(ui());
    expect(within(sidebar()).queryByRole('link', { name: 'Rent comps' })).toBeNull();
    expect(visible.some((i) => i.label === 'Rent comps')).toBe(false);
  });

  it.each(visible.map((i) => [i.label, i.href] as const))(
    'marks only %s active on %s',
    (label, href) => {
      for (const path of [href, `${href}/abc`]) {
        pathname = path;
        const { unmount } = render(ui());
        const active = Array.from(sidebar().querySelectorAll('a.active'));
        expect(active).toHaveLength(1);
        expect(active[0].textContent?.startsWith(label)).toBe(true);
        expect(active[0].getAttribute('aria-current')).toBe('page');
        expect(sidebar().querySelectorAll('[aria-current]')).toHaveLength(1);
        unmount();
      }
    },
  );

  it('has no active item on the hidden Rent comps route but keeps its title', () => {
    pathname = '/rent-comps';
    render(ui());
    expect(sidebar().querySelectorAll('a.active')).toHaveLength(0);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Rent comps');
  });
});
