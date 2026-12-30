// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ManagerShell } from '@/components/shell/ManagerShell';
import { MemberContext } from '@/components/shell/member';
import { PageHeader } from '@/components/shell/PageHeader';
import { RoleNotice } from '@/components/shell/RoleNotice';
import { WayTo } from '@/components/shell/WayTo';
import type { Area, Member } from '@/lib/auth/areas';
import { browserParts } from '../lease-editor/fixture';

let pathname = '/dashboard';
vi.mock('next/navigation', () => ({
  usePathname: () => pathname,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock('@/app/(auth)/sign-out/actions', () => ({ signOutAction: vi.fn() }));
vi.mock('@/app/(manager)/own-details', () => ({ saveOwnDetailsAction: vi.fn() }));
vi.mock('@/app/(manager)/own-login', () => ({
  changePasswordAction: vi.fn(),
  askForEmailAction: vi.fn(),
  confirmEmailAction: vi.fn(),
}));
vi.mock('@/components/shell/email-notices', () => ({ setEmailNoticesAction: vi.fn() }));

const helper = (...areas: Area[]): Member => ({ role: 'HELPER', areas });
const manager: Member = { role: 'MANAGER' };

beforeEach(() => {
  browserParts();
  pathname = '/dashboard';
  window.history.replaceState(null, '', '/dashboard');
});
afterEach(cleanup);

describe('a way to a page', () => {
  const way = (who: Member, page: string) => {
    const { container } = render(
      <MemberContext.Provider value={who}>
        <WayTo page={page} instead="Unit 4B">
          <a href={page}>Unit 4B</a>
        </WayTo>
      </MemberContext.Provider>,
    );
    expect(container.textContent).toBe('Unit 4B');
    return container.querySelector('a') !== null;
  };

  it('is there for whoever may open the page', () => {
    expect(way(manager, '/money')).toBe(true);
    expect(way(helper('MONEY'), '/money')).toBe(true);
    expect(way(helper('MONEY'), '/leases/one?tab=payments')).toBe(false);
    expect(way(helper('LEASING'), '/leases/one?tab=payments')).toBe(true);
    // Where the page is nobody's in particular, it is open to everybody.
    expect(way(helper('REPAIRS'), '/api/files/one')).toBe(true);
  });

  it('is nothing at all where nothing else is said', () => {
    const { container } = render(
      <MemberContext.Provider value={helper('REPAIRS')}>
        <WayTo page="/returns">
          <a href="/returns">Returns</a>
        </WayTo>
      </MemberContext.Provider>,
    );
    expect(container.innerHTML).toBe('');
  });
});

describe('the frame around a helper’s pages', () => {
  const shell = (who: Member, children: React.ReactNode = 'content') =>
    render(
      <ManagerShell
        user={{ ...who, name: 'Casey Lane', email: 'casey@example.test', initials: 'CL' }}
      >
        {children}
      </ManagerShell>,
    );
  const bar = (name: string) =>
    within(screen.getByRole('navigation', { name }))
      .queryAllByRole('link')
      .map((link) => link.textContent || link.getAttribute('aria-label'));

  it.each<[Area[], string[]]>([
    [['REPAIRS'], ['Today', 'Homes', 'Repairs']],
    [['LEASING'], ['Today', 'Homes', 'Leasing']],
    [['MONEY'], ['Today', 'Homes', 'Money']],
    [
      ['REPAIRS', 'LEASING'],
      ['Today', 'Homes', 'Repairs', 'Leasing'],
    ],
  ])('has the places of %j', (areas, places) => {
    shell(helper(...areas));
    expect(bar('Main')).toEqual(places);
  });

  it('adds the only thing there is to add without asking which', () => {
    shell(helper('REPAIRS'));
    const [inBar, onPhone] = screen.getAllByRole('link', { name: 'Add repair' });
    for (const one of [inBar, onPhone])
      expect(one.getAttribute('href')).toBe('/properties?add=repair');
    expect(screen.queryByRole('button', { name: 'Add' })).toBeNull();
    cleanup();

    shell(helper('LEASING'));
    fireEvent.click(screen.getAllByRole('button', { name: 'Add' })[0]);
    expect(screen.getAllByRole('listitem').map((one) => one.textContent)).toEqual([
      'Tenant',
      'Lease',
      'Upload lease',
    ]);
  });

  it('offers on a page only what they can do, and the way back to what is theirs', () => {
    pathname = '/leases/one/ledger';
    const page = (
      <PageHeader
        title="Dana Ortiz"
        back={{ href: '/leases/one?tab=payments', label: 'Lease' }}
        actions={[
          { label: 'Statement', href: '/leases/one/deposit' },
          { label: 'Renew', href: '/leases/new?renew=one' },
        ]}
      />
    );
    const said = () => ({
      back: document.querySelector('.topbar-back')?.textContent ?? null,
      actions: [...document.querySelectorAll('.topbar-actions a')].map((one) => one.textContent),
    });
    shell(helper('MONEY'), page);
    expect(said()).toEqual({ back: null, actions: ['Statement'] });
    cleanup();
    shell(helper('MONEY', 'LEASING'), page);
    expect(said()).toEqual({ back: 'Lease', actions: ['Statement', 'Renew'] });
  });

  it('has their own things in the account, and none of the company’s settings', () => {
    const links = (...areas: Area[]) => {
      const details = { name: 'Casey Lane', company: 'Mills Homes', phone: '', isCalled: false };
      const user = { ...helper(...areas), name: 'Casey Lane', email: 'casey@example.test' };
      render(
        <ManagerShell user={{ ...user, initials: 'CL', details, emailNotices: true }}>
          content
        </ManagerShell>,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Account menu · CL' }));
      const panel = screen.getByRole('button', { name: 'Sign out' }).closest('div')!;
      expect(within(panel).getByRole('button', { name: /^Your details/ })).toBeTruthy();
      expect(panel.textContent).toContain('Email notices');
      const all = within(panel).queryAllByRole('link');
      cleanup();
      return all.map((link) => link.getAttribute('href'));
    };
    expect(links('REPAIRS')).toEqual([]);
    expect(links('LEASING')).toEqual([]);
    expect(links('MONEY')).toEqual(['/notifications']);
  });

  it('lets them change their name and phone, and not the company’s name', () => {
    const user = { name: 'Casey Lane', email: 'casey@example.test', initials: 'CL' };
    const details = { name: 'Casey Lane', company: 'Mills Homes', phone: '', isCalled: false };
    render(<ManagerShell user={{ ...user, ...helper('REPAIRS'), details }}>content</ManagerShell>);
    fireEvent.click(screen.getByRole('button', { name: 'Account menu · CL' }));
    fireEvent.click(screen.getByRole('button', { name: /^Your details/ }));
    const dialog = within(screen.getByRole('dialog', { name: 'Your details' }));
    expect(
      dialog
        .getAllByRole<HTMLInputElement>('textbox')
        .map(({ name, readOnly }) => [name, readOnly]),
    ).toEqual([
      ['name', false],
      ['phone', false],
    ]);
  });
});

it('says why somebody was led away from a page, once', () => {
  window.history.replaceState(null, '', '/dashboard?notice=role&look=rent');
  const { rerender } = render(<RoleNotice role="helper" />);
  expect(screen.getByRole('status').textContent).toContain('You don’t have access to that page.');
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss account notice' }));
  expect(window.location.search).toBe('?look=rent');
  // The router draws a page again when its address changes.
  rerender(<RoleNotice role="helper" />);
  expect(screen.queryByRole('status')).toBeNull();
});
