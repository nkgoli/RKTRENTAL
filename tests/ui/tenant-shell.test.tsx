// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TenantShell } from '@/components/shell/TenantShell';

let pathname = '/home';
vi.mock('next/navigation', () => ({ usePathname: () => pathname }));
vi.mock('@/app/(auth)/sign-out/actions', () => ({ signOutAction: vi.fn() }));
vi.mock('@/components/shell/email-notices', () => ({ setEmailNoticesAction: vi.fn() }));

const manager = { name: 'Jordan Mills', email: 'jordan@example.test', phone: '(512) 555-0100' };
const show = (over: Partial<Parameters<typeof TenantShell>[0]> = {}) =>
  render(
    <TenantShell
      initials="AR"
      name="Alex Rivera"
      home="Cedar Row 6"
      manager={manager}
      emailNotices
      {...over}
    >
      content
    </TenantShell>,
  );
const bar = () => within(screen.getByRole('banner'));
const links = () =>
  bar()
    .queryAllByRole('link')
    .map((link) => [link.getAttribute('aria-label'), link.getAttribute('href')]);

beforeEach(() => {
  pathname = '/home';
  window.scrollY = 0;
});
afterEach(cleanup);

describe('the bar above a tenant’s pages', () => {
  it('says on Home what their home is called, and has a call, a message and their account', () => {
    show();
    expect(bar().getByRole('heading', { level: 1 }).textContent).toBe('Cedar Row 6');
    expect(links()).toEqual([
      ['Call Jordan Mills', 'tel:5125550100'],
      ['Message Jordan Mills', 'mailto:jordan@example.test'],
    ]);
    fireEvent.click(bar().getByRole('button', { name: 'Account menu · AR' }));
    expect(bar().getByText('Alex Rivera')).toBeTruthy();
    expect(bar().getByRole('switch', { name: 'Email notices' })).toBeTruthy();
    expect(bar().getByRole('button', { name: 'Sign out' })).toBeTruthy();
  });

  it('leaves out a call that nobody could take, and is still a page without a lease', () => {
    show({ manager: { ...manager, phone: null } });
    expect(links()).toEqual([['Message Jordan Mills', 'mailto:jordan@example.test']]);
    cleanup();
    show({ manager: undefined, home: undefined, emailNotices: undefined });
    expect(links()).toEqual([]);
    expect(bar().getByRole('heading', { level: 1 }).textContent).toBe('Home');
    fireEvent.click(bar().getByRole('button', { name: 'Account menu · AR' }));
    expect(bar().queryByRole('switch')).toBeNull();
  });

  it.each([
    ['/pay', 'Payments'],
    ['/lease', 'Lease'],
    ['/repairs', 'Repairs'],
    ['/repairs/new', 'Report a repair'],
  ])('says where they are on %s, with the way back to Home', (path, title) => {
    pathname = path;
    show();
    expect(bar().getByRole('heading', { level: 1 }).textContent).toBe(title);
    expect(links()).toEqual([['Back', '/home']]);
    expect(bar().queryByRole('button')).toBeNull();
  });

  it('gets a line only once something has gone under it', () => {
    show();
    const header = screen.getByRole('banner');
    expect(header.hasAttribute('data-over')).toBe(false);
    window.scrollY = 40;
    fireEvent.scroll(window);
    expect(header.hasAttribute('data-over')).toBe(true);
    window.scrollY = 0;
    fireEvent.scroll(window);
    expect(header.hasAttribute('data-over')).toBe(false);
  });

  it('can be skipped', () => {
    show();
    expect(screen.getByRole('link', { name: 'Skip to main content' }).getAttribute('href')).toBe(
      '#tenant-main',
    );
    expect(screen.getByRole('main').id).toBe('tenant-main');
  });
});
