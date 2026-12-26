// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import type { Viewer } from '@/lib/auth/areas';
import type { TenantRow } from '@/lib/tenants/queries';

const setHeader = vi.fn();
const list = vi.fn();
const read = vi.fn();
const manager: Viewer = { organizationId: 'org-demo', role: 'MANAGER' };
const fixture = { who: manager };
const redirect = vi.fn((href: string) => {
  throw new Error(`NEXT_REDIRECT ${href}`);
});

vi.mock('next/navigation', () => ({
  redirect: (href: string) => redirect(href),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => '/tenants',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/lib/auth/access', () => ({
  requireArea: async () => fixture.who,
}));
vi.mock('@/components/shell/PageHeader', () => ({
  PageHeader: (props: unknown) => {
    setHeader(props);
    return null;
  },
}));
vi.mock('@/lib/tenants/queries', () => ({
  organizationTenants: (...given: unknown[]) => {
    read(given[0], given[3]);
    return {
      list,
      stats: async () => ({
        activeTenants: 7,
        moveIns30: 0,
        endingSoon: 0,
        outstandingCents: 0,
        owingTenants: 0,
        pastOwedCents: 0,
      }),
      formOptions: async () => [{ id: 'maple', name: 'Maple Court', units: [] }],
      setupRows: async () => [],
    };
  },
}));

const { default: TenantsPage } = await import('@/app/(manager)/tenants/page');
const { leads } = await import('@/lib/auth/areas');

async function renderPage(params: Record<string, string>) {
  render(await TenantsPage({ searchParams: Promise.resolve(params) }));
}

beforeEach(() => {
  fixture.who = manager;
  list.mockResolvedValue({ rows: [], total: 0 });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('tenant directory', () => {
  it('leads to Applications, and to adding whoever has signed a lease already', async () => {
    await renderPage({ view: 'directory' });
    expect(setHeader).toHaveBeenCalledWith(
      expect.objectContaining({
        actions: [
          { label: 'Add tenant', href: '/properties?add=tenants' },
          {
            label: 'Review applications',
            href: '/applications',
            primary: true,
            icon: 'arrow-right',
          },
        ],
      }),
    );
    expect(screen.getByRole('heading', { name: 'No tenants yet' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Add tenant' }).getAttribute('href')).toBe(
      '/properties?add=tenants',
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps the selected property on the Applications route', async () => {
    await renderPage({ view: 'directory', property: 'maple' });
    expect(setHeader.mock.calls[0][0].actions[1].href).toBe('/applications?propertyId=maple');
  });

  it('sends legacy ?add=1 links to Applications with property scope', async () => {
    await expect(renderPage({ property: 'maple', add: '1' })).rejects.toThrow(
      'NEXT_REDIRECT /applications?propertyId=maple',
    );
    await expect(renderPage({ view: 'status', add: '1' })).rejects.toThrow(
      'NEXT_REDIRECT /applications',
    );
    expect(list).not.toHaveBeenCalled();
  });
});

describe('tenant directory without the books', () => {
  const alex: TenantRow = {
    id: 'alex',
    name: 'Alex Rivera',
    email: 'alex@example.test',
    phone: null,
    status: 'CURRENT',
    balanceCents: 0,
    owes: [],
    property: { id: 'maple', name: 'Maple Court', isImplicit: false },
    unit: { id: 'home', number: '4B' },
    lease: { id: 'lease', endDate: new Date('2027-08-31'), monthly: false },
  };
  const columns = () => screen.getAllByRole('columnheader').map(({ textContent }) => textContent);
  const words = (elements: HTMLElement[]) => elements.map(({ textContent }) => textContent);
  const chips = () => {
    const nav = screen.getByRole('navigation', { name: 'Filter by status' });
    return words(within(nav).getAllByRole('link'));
  };
  /** The menu of a row is only there once it is opened. */
  const ways = () =>
    screen.getAllByRole('link', { hidden: true }).map((link) => link.getAttribute('href'));
  const asked = () => list.mock.calls.map(([{ status }]) => status);

  beforeEach(() => {
    list.mockResolvedValue({ rows: [alex], total: 1 });
  });

  it('has all of it for whoever keeps them too', async () => {
    fixture.who = { ...manager, role: 'HELPER', areas: ['LEASING', 'MONEY'] };
    await renderPage({ view: 'directory', status: 'late' });
    expect(read).toHaveBeenCalledWith('org-demo', { money: true });
    expect(asked()).toEqual(['late']);
    expect(chips()).toEqual(['All', 'Current', 'Late', 'Past', 'No lease']);
    expect(columns()).toContain('Balance');
    expect(screen.getByRole('region', { name: 'Tenant balances' })).toBeTruthy();
    expect(ways()).toContain('/tenants?view=status');
  });

  it('says nothing of who owes what, however it is asked for', async () => {
    fixture.who = { ...manager, role: 'HELPER', areas: ['LEASING', 'REPAIRS'] };
    await renderPage({ view: 'status', status: 'late' });
    expect(read).toHaveBeenCalledWith('org-demo', { money: false });
    expect(asked()).toEqual(['all']);
    expect(chips()).toEqual(['All', 'Current', 'Past', 'No lease']);
    expect(columns()).toEqual(['Tenant', 'Property / unit', 'Lease end', 'Status', 'Actions']);
    expect(document.body.textContent).toContain('Active tenants7');
    expect(document.body.textContent).not.toMatch(/balance|\$|ledger|owe/i);
    // Nothing leads to a page that isn't theirs.
    expect(ways().filter((href) => !leads(fixture.who, href!))).toEqual([]);
    expect(ways().filter((href) => /payments|ledger|view=status/.test(href!))).toEqual([]);
  });
});
