// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ManagerShell } from '@/components/shell/ManagerShell';
import { MANAGER_PAGES } from '@/components/shell/nav';
import { PageHeader } from '@/components/shell/PageHeader';
import type { Area } from '@/lib/auth/areas';
import type { DetailErrors, OwnDetails, OwnProfile } from '@/lib/auth/own-details';

let pathname = '/dashboard';
const saveOwnDetails = vi.hoisted(() =>
  vi.fn<(typed: OwnDetails) => Promise<DetailErrors | null>>(),
);
vi.mock('next/navigation', () => ({
  usePathname: () => pathname,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock('@/app/(auth)/sign-out/actions', () => ({ signOutAction: vi.fn() }));
vi.mock('@/app/(manager)/own-details', () => ({ saveOwnDetailsAction: saveOwnDetails }));
vi.mock('@/app/(manager)/own-login', () => ({
  changePasswordAction: vi.fn(),
  askForEmailAction: vi.fn(),
  confirmEmailAction: vi.fn(),
}));

beforeEach(() => {
  pathname = '/dashboard';
  const modal = HTMLDialogElement.prototype;
  modal.showModal = function () {
    this.open = true;
    this.querySelector('input')?.focus();
  };
  modal.close = function () {
    this.open = false;
  };
});
afterEach(cleanup);

const ui = () => <ManagerShell>content</ManagerShell>;
const main = () => within(screen.getByRole('navigation', { name: 'Main' }));
const tabs = () => within(screen.getByRole('navigation', { name: 'Tabs' }));
const names = (nav: ReturnType<typeof main>) =>
  nav.getAllByRole('link').map((link) => [link.textContent, link.getAttribute('href')]);
const PLACES = [
  ['Today', '/dashboard'],
  ['Homes', '/properties'],
  ['Money', '/money'],
  ['Leasing', '/leasing'],
];

describe('the places', () => {
  it('are the same four in the bar and along the bottom of a phone, with Add between them', () => {
    render(ui());
    expect(names(main())).toEqual(PLACES);
    expect(names(tabs())).toEqual(PLACES);
    const bottom = screen.getByRole('navigation', { name: 'Tabs' });
    expect(within(bottom.children[2] as HTMLElement).getByRole('button').ariaLabel).toBe('Add');
  });

  it.each([
    ['/dashboard', 'Today', 'page'],
    ['/properties', 'Homes', 'page'],
    ['/properties/maple/units/4b', 'Homes', 'true'],
    ['/maintenance', 'Homes', 'true'],
    ['/returns', 'Money', 'true'],
    ['/leases/abc', 'Leasing', 'true'],
    ['/owners', null, null],
    ['/more', null, null],
  ])('on %s: %s is current', (path, place, current) => {
    pathname = path;
    render(ui());
    for (const nav of [main(), tabs()]) {
      const marked = nav.getAllByRole('link').filter((link) => link.hasAttribute('aria-current'));
      expect(marked.map((link) => link.textContent)).toEqual(place ? [place] : []);
      expect(marked[0]?.getAttribute('aria-current') ?? null).toBe(current);
    }
  });

  it('says beside Today what waits there', () => {
    render(<ManagerShell waiting={<b>5</b>}>content</ManagerShell>);
    for (const nav of [main(), tabs()])
      expect(nav.getAllByText('5').map((count) => count.parentElement!.textContent)).toEqual([
        'Today5',
      ]);
  });
});

describe('the head of a page', () => {
  it('have the messages beside them, with how many are unread', () => {
    const inbox = (role: string, ...areas: Area[]) => {
      cleanup();
      const user = { role, areas, name: 'Robin Hale', email: 'robin@example.com', initials: 'RH' };
      render(
        <ManagerShell user={user} unread={<b>3</b>}>
          content
        </ManagerShell>,
      );
      const link = screen.queryByRole('link', { name: /^Messages/ });
      return link && [link.textContent, link.getAttribute('href'), link.ariaCurrent];
    };
    expect(inbox('MANAGER')).toEqual(['Messages 3', '/inbox', null]);
    expect(inbox('HELPER', 'LEASING')).toEqual(['Messages 3', '/inbox', null]);
    expect(inbox('HELPER', 'REPAIRS', 'MONEY')).toBeNull();
    pathname = '/inbox';
    // The page itself says which.
    expect(inbox('MANAGER')).toEqual(['Messages ', '/inbox', 'page']);
    // It belongs to none of the places.
    for (const nav of [main(), tabs()])
      expect(nav.getAllByRole('link').some((link) => link.ariaCurrent)).toBe(false);
    expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
  });

  it('names the page and leads back to its place', () => {
    const { rerender } = render(ui());
    for (const [path, title, back] of [
      ['/payments', 'Payments', 'Homes'],
      ['/returns', 'Portfolio returns', 'Money'],
      ['/rent-analysis/property-1', 'Rent analysis', 'Leasing'],
      ['/rent-comps', 'Rent comps', 'Leasing'],
      ['/leases', 'Leases', 'Leasing'],
      ['/owners', 'Owners', null],
    ]) {
      pathname = path!;
      rerender(ui());
      expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(title);
      expect(document.querySelector('.topbar-back')?.textContent ?? null).toBe(back);
    }
  });

  it('leaves the head to a place, and to a page that heads itself', () => {
    const { rerender } = render(ui());
    for (const path of [
      '/dashboard',
      '/properties',
      '/money',
      '/leasing',
      '/properties/maple/leases',
      '/roi-analysis',
      '/taxes',
      '/leases/new',
      '/leases/templates',
      '/leases/templates/abc',
      '/leases/rules',
    ]) {
      pathname = path;
      rerender(ui());
      expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
    }
    for (const path of ['/properties/new', '/properties/archived', '/properties/maple/edit']) {
      pathname = path;
      rerender(ui());
      expect(screen.getByRole('heading', { level: 1 })).toBeTruthy();
    }
  });

  it('shows what the page says about itself, and what can be done on it', () => {
    pathname = '/owners';
    const { rerender } = render(ui());
    const add = screen.getByRole('link', { name: 'Add owner' });
    expect([add.getAttribute('href'), add.className]).toEqual(['/owners?add=1', 'btn btn-primary']);
    pathname = '/leases/abc';
    rerender(
      <ManagerShell>
        <PageHeader title="Dana Ortiz" back={{ href: '/leases?tab=drafts', label: 'Leases' }} />
      </ManagerShell>,
    );
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Dana Ortiz');
    expect(screen.getByRole('link', { name: 'Leases' }).getAttribute('href')).toBe(
      '/leases?tab=drafts',
    );
  });
});

describe('the account', () => {
  it('has the pages that belong to no place, and signing out', () => {
    render(ui());
    fireEvent.click(screen.getByRole('button', { name: 'Account menu · JM' }));
    expect(screen.getByText('Jordan Mills')).toBeTruthy();
    const own = MANAGER_PAGES.filter(({ place, hidden }) => place === 'account' && !hidden);
    expect(own.length).toBeGreaterThan(3);
    for (const { label, href } of own)
      expect(screen.getByRole('link', { name: label }).getAttribute('href')).toBe(href);
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeTruthy();
    // Only where the frame knows whose account it is.
    expect(screen.queryByRole('button', { name: /^Your details/ })).toBeNull();
  });

  it('says who the manager is, and changes it', async () => {
    const shell = (details: OwnProfile) => (
      <ManagerShell
        user={{ name: details.name, email: 'jordan@example.test', initials: 'JM', details }}
      >
        content
      </ManagerShell>
    );
    const jordan = { name: 'Jordan Mills', company: '', phone: '', isCalled: true };
    const { rerender } = render(shell(jordan));
    const menu = screen.getByRole('button', { name: 'Account menu · JM' });
    const entry = () => screen.getByRole('button', { name: /^Your details/ });
    fireEvent.click(menu);
    expect(screen.getByText('jordan@example.test')).toBeTruthy();
    expect(entry().textContent).toBe('Your details Add your phone');
    fireEvent.click(entry());
    expect(menu.getAttribute('aria-expanded')).toBe('false');
    const dialog = within(screen.getByRole('dialog', { name: 'Your details' }));
    const field = (name: RegExp) => dialog.getByRole<HTMLInputElement>('textbox', { name });
    const phone = field(/^Phone/);
    expect([field(/^Name/).value, phone.value, phone.type]).toEqual(['Jordan Mills', '', 'tel']);
    expect(dialog.getByText('Shown to your tenants.')).toBeTruthy();
    // What the company is called has a page of its own.
    expect(dialog.queryByRole('textbox', { name: /^Company/ })).toBeNull();

    // It says "Saving…" for a moment longer than the answer takes.
    const save = async () => fireEvent.click(await dialog.findByRole('button', { name: 'Save' }));
    saveOwnDetails.mockResolvedValueOnce({ phone: 'Enter a valid phone number.' });
    fireEvent.change(phone, { target: { value: '12' } });
    await save();
    expect((await dialog.findByRole('alert')).textContent).toBe('Enter a valid phone number.');
    expect(phone.getAttribute('aria-invalid')).toBe('true');
    await waitFor(() => expect(document.activeElement).toBe(phone));
    saveOwnDetails.mockRejectedValueOnce(new Error('offline'));
    await save();
    expect(await dialog.findByText('That was not saved. Try again.')).toBeTruthy();

    saveOwnDetails.mockResolvedValueOnce(null);
    fireEvent.change(phone, { target: { value: '(512) 555-0123' } });
    await save();
    expect(await screen.findByText('Details saved.')).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: 'Your details' })).toBeNull();
    // Together with the dialog's end: a moment later could be too early on a slow computer.
    expect(document.activeElement).toBe(menu);
    const wrong = { name: 'Jordan Mills', phone: '12' };
    const saved = { name: 'Jordan Mills', phone: '(512) 555-0123' };
    expect(saveOwnDetails.mock.calls).toEqual([[wrong], [wrong], [saved]]);

    // Not while it still says "Saving…": React would put off what is drawn now.
    await dialog.findByText('Save');
    rerender(shell({ ...jordan, ...saved, company: 'Mills Homes' }));
    fireEvent.click(menu);
    expect(screen.getByText('Mills Homes')).toBeTruthy();
    expect(entry().textContent).toBe('Your details ');
  });

  it('asks nobody for a number that tenants are never given', () => {
    const user = { name: 'Jordan Mills', email: 'jordan@example.test', initials: 'JM' };
    const details = { name: 'Jordan Mills', company: 'Mills Homes', phone: '', isCalled: false };
    render(<ManagerShell user={{ ...user, details }}>content</ManagerShell>);
    fireEvent.click(screen.getByRole('button', { name: 'Account menu · JM' }));
    const entry = screen.getByRole('button', { name: /^Your details/ });
    expect(entry.textContent).toBe('Your details ');
    fireEvent.click(entry);
    const dialog = within(screen.getByRole('dialog', { name: 'Your details' }));
    expect(dialog.getByRole('textbox', { name: /^Phone/ })).toBeTruthy();
    expect(dialog.queryByText('Shown to your tenants.')).toBeNull();
  });
});

describe('Add', () => {
  const add = () => screen.getAllByRole('button', { name: 'Add' })[0];

  it('offers what can be written down, and closes with Escape', () => {
    render(ui());
    expect(add().getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(add());
    const menu = document.getElementById(add().getAttribute('aria-controls')!)!;
    expect(
      within(menu)
        .getAllByRole('link')
        .map((link) => [link.textContent, link.getAttribute('href')]),
    ).toEqual([
      ['Payment', '/properties?add=payment'],
      ['Repair', '/properties?add=repair'],
      ['Cost', '/money?add=cost'],
      ['Other income', '/money?add=income'],
      ['Tenant', '/properties?add=tenants'],
      ['Lease', '/leases/new'],
      ['Upload lease', '/properties?add=lease'],
      ['Home', '/properties/new'],
    ]);
    fireEvent.keyDown(within(menu).getAllByRole('link')[0], { key: 'Escape' });
    expect(menu.isConnected).toBe(false);
    expect(document.activeElement).toBe(add());
    fireEvent.click(add());
    fireEvent.pointerDown(document.body);
    expect(add().getAttribute('aria-expanded')).toBe('false');
  });

  it('opens in place where the page can do that', () => {
    render(ui());
    const asked: string[] = [];
    const page = (event: Event) => {
      asked.push((event as CustomEvent<string>).detail);
      event.preventDefault();
    };
    window.addEventListener('rr:go', page);
    fireEvent.click(add());
    // False: the browser stays where it is.
    expect(fireEvent.click(screen.getByRole('link', { name: 'Payment' }))).toBe(false);
    window.removeEventListener('rr:go', page);
    expect(asked).toEqual(['/properties?add=payment']);
    expect(add().getAttribute('aria-expanded')).toBe('false');
  });
});

describe('Find', () => {
  const finder = () => screen.queryByRole('dialog', { name: 'Find' });
  const key = (init: KeyboardEventInit, at: Element = document.body) => fireEvent.keyDown(at, init);

  it('opens from the bar, and gives the keyboard back when it closes', () => {
    render(ui());
    const trigger = screen.getByRole('button', { name: 'Find' });
    trigger.focus();
    fireEvent.click(trigger);
    expect(document.activeElement).toBe(within(finder()!).getByRole('searchbox'));
    fireEvent.click(within(finder()!).getByRole('button', { name: 'Close' }));
    expect(finder()).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it.each([{ key: '/' }, { key: 'k', ctrlKey: true }, { key: 'K', metaKey: true }])(
    'opens with %j',
    (pressed) => {
      render(ui());
      // False: the key does nothing else.
      expect(key(pressed)).toBe(false);
      expect(finder()).toBeTruthy();
    },
  );

  it('leaves other keys, somebody who is typing and an open dialog alone', () => {
    render(
      <ManagerShell>
        <input aria-label="Note" />
      </ManagerShell>,
    );
    for (const pressed of [
      { key: 'k' },
      { key: 'Escape' },
      { key: 'Tab' },
      { key: '/', ctrlKey: true },
    ])
      expect(key(pressed)).toBe(true);
    expect(key({ key: '/' }, screen.getByRole('textbox'))).toBe(true);
    expect(finder()).toBeNull();
    const other = document.body.appendChild(document.createElement('dialog'));
    other.open = true;
    expect(key({ key: 'k', ctrlKey: true })).toBe(true);
    other.remove();
    expect(finder()).toBeNull();
    // Also while typing: it is no letter.
    key({ key: 'k', ctrlKey: true }, screen.getByRole('textbox'));
    expect(finder()).toBeTruthy();
  });
});
