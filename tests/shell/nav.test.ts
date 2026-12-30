import { describe, expect, it } from 'vitest';
import {
  ADD,
  addable,
  findManagerPage,
  forWhom,
  MANAGER_PAGES,
  pagesIn,
  placeOf,
  PLACES,
  placesOf,
  tenantBack,
  tenantTitle,
} from '@/components/shell/nav';
import { AREAS, mayOpen, type Area } from '@/lib/auth/areas';

const manager = { role: 'MANAGER' };
const helper = (...areas: Area[]) => ({ role: 'HELPER', areas });

describe('the places of the app', () => {
  it('has four, and each has a page of its own', () => {
    expect(PLACES.map(({ label, href }) => [label, href])).toEqual([
      ['Today', '/dashboard'],
      ['Homes', '/properties'],
      ['Money', '/money'],
      ['Leasing', '/leasing'],
    ]);
    for (const { key, label, href } of PLACES)
      expect(findManagerPage(href)).toMatchObject({ place: key, label, href });
    expect(new Set(MANAGER_PAGES.map(({ href }) => href)).size).toBe(MANAGER_PAGES.length);
  });

  it.each([
    ['/dashboard', 'Today'],
    ['/properties', 'Homes'],
    ['/properties/maple/edit', 'Homes'],
    ['/tenants/alex', 'Homes'],
    ['/payments', 'Homes'],
    ['/maintenance/new', 'Homes'],
    ['/maintenance/vendors', 'Homes'],
    ['/documents', 'Homes'],
    ['/returns', 'Money'],
    ['/roi-analysis', 'Money'],
    ['/taxes', 'Money'],
    ['/applications/send', 'Leasing'],
    ['/leases/new', 'Leasing'],
    ['/leases/templates/texas', 'Leasing'],
    ['/rent-analysis', 'Leasing'],
    ['/rent-comps', 'Leasing'],
    ['/owners', undefined],
    ['/notifications/automatic', undefined],
    ['/payments/settings', undefined],
    ['/integrations', undefined],
    ['/more', undefined],
    ['/properties-old', undefined],
  ])('finds %s in %s', (pathname, place) => {
    expect(placeOf(pathname)?.label).toBe(place);
  });

  it('knows a page from the one it is under', () => {
    expect(findManagerPage('/leases/abc')?.label).toBe('Leases');
    expect(findManagerPage('/leases/templates/abc')?.label).toBe('Templates');
    expect(findManagerPage('/leases/rules')?.label).toBe('House rules');
    expect(findManagerPage('/maintenance/abc/edit')?.label).toBe('Repairs');
    expect(findManagerPage('/maintenance/vendors')?.label).toBe('Vendors');
    expect(findManagerPage('/notifications')?.label).toBe('Reminders');
    expect(findManagerPage('/notifications/automatic')?.label).toBe('Automatic emails');
    expect(findManagerPage('/payments')?.label).toBe('Payments');
    expect(findManagerPage('/payments/settings')?.label).toBe('Payment settings');
  });
});

describe('the app of a helper', () => {
  const menu = (...areas: Area[]) => {
    const who = helper(...areas);
    return Object.fromEntries(
      placesOf(who).map(({ key, label }) => [label, pagesIn(key, who).map((page) => page.label)]),
    );
  };

  it.each<[Area[], Record<string, string[]>]>([
    [['REPAIRS'], { Today: ['Today'], Homes: ['Homes'], Repairs: ['Repairs', 'Vendors'] }],
    [
      ['LEASING'],
      {
        Today: ['Today'],
        Homes: ['Homes', 'Tenants', 'Messages', 'Files'],
        Leasing: [
          ...['Leasing', 'Applications', 'Leases', 'Templates', 'House rules'],
          'Rent analysis',
        ],
      },
    ],
    [
      ['MONEY'],
      {
        Today: ['Today'],
        Homes: ['Homes', 'Payments'],
        Money: ['Money', 'Returns', 'ROI analysis', 'Taxes'],
      },
    ],
    [
      ['REPAIRS', 'LEASING'],
      {
        Today: ['Today'],
        Homes: ['Homes', 'Tenants', 'Messages', 'Files'],
        Repairs: ['Repairs', 'Vendors'],
        Leasing: [
          ...['Leasing', 'Applications', 'Leases', 'Templates', 'House rules'],
          'Rent analysis',
        ],
      },
    ],
    [
      ['REPAIRS', 'MONEY'],
      {
        Today: ['Today'],
        Homes: ['Homes', 'Payments', 'Repairs', 'Vendors'],
        Money: ['Money', 'Returns', 'ROI analysis', 'Taxes'],
      },
    ],
  ])('has the places and pages of what they work on: %s', (areas, pages) => {
    expect(menu(...areas)).toEqual(pages);
  });

  it('has no settings, and is the whole app for whoever does everything', () => {
    const account = (who: { role: string; areas?: Area[] }) =>
      pagesIn('account', who).map(({ label }) => label);
    expect(account(manager)).toEqual([
      'Company',
      'Team',
      'Owners',
      'Reminders',
      'Automatic emails',
      'Payment settings',
      'Connected services',
    ]);
    expect(account(helper('MONEY'))).toEqual(['Reminders']);
    expect(account(helper('REPAIRS', 'LEASING'))).toEqual([]);
    expect(placesOf(manager)).toEqual(PLACES);
    expect(placesOf(helper(...AREAS))).toEqual(PLACES);
  });

  it('puts repairs where the menu has them', () => {
    const repairs = helper('REPAIRS');
    for (const page of ['/maintenance/new', '/maintenance/vendors'])
      expect(placeOf(page, placesOf(repairs))?.label).toBe('Repairs');
    expect(placeOf('/properties/maple', placesOf(repairs))?.label).toBe('Homes');
    expect(placeOf('/maintenance/new', placesOf(helper('REPAIRS', 'MONEY')))?.label).toBe('Homes');
  });

  it('offers to add what they work on', () => {
    const add = (...areas: Area[]) => addable(helper(...areas)).map(({ label }) => label);
    expect(add('REPAIRS')).toEqual(['Repair']);
    expect(add('LEASING')).toEqual(['Tenant', 'Lease', 'Upload lease']);
    expect(add('MONEY')).toEqual(['Payment', 'Cost', 'Other income']);
    expect(add(...AREAS)).toEqual([
      'Payment',
      'Repair',
      'Cost',
      'Other income',
      'Tenant',
      'Lease',
      'Upload lease',
    ]);
    expect(addable(manager)).toEqual(ADD);
  });

  it('leads only where they can go', () => {
    const links = [{ href: '/leases/1' }, { href: '/leases/1/ledger' }, { href: 'tel:5125550100' }];
    expect(forWhom(manager, links)).toEqual(links);
    expect(forWhom(helper('MONEY'), links)).toEqual(links.slice(1));
    for (const areas of [['REPAIRS'], ['LEASING'], ['MONEY']] as Area[][]) {
      const who = helper(...areas);
      for (const { href } of [...placesOf(who), ...addable(who), ...pagesIn('account', who)])
        expect(mayOpen(who, href), `${areas}: ${href}`).toBe(true);
    }
  });
});

describe('what can be added', () => {
  it('is a payment, a repair, a cost, other income, a tenant, a lease or a home', () => {
    expect(ADD.map(({ label }) => label)).toEqual([
      'Payment',
      'Repair',
      'Cost',
      'Other income',
      'Tenant',
      'Lease',
      'Upload lease',
      'Home',
    ]);
    for (const { href } of ADD) expect(placeOf(href.split('?')[0])).toBeTruthy();
  });

  it('is a tenant with the home they rent, never on their own', () => {
    const actions = [...MANAGER_PAGES.flatMap(({ actions: own }) => own ?? []), ...ADD];
    expect(
      actions
        .filter(({ label, href }) => /tenant/i.test(`${label} ${href}`))
        .map(({ href }) => href),
    ).toEqual(['/properties?add=tenants']);
  });

  it.each([
    ['an owner', 'the owners', '/owners', 'Add owner'],
    ['a vendor', 'the vendors', '/maintenance/vendors', 'Add vendor'],
    ['somebody', 'the team', '/team', 'Add person'],
  ])('is %s on the page of %s', (_, __, page, label) => {
    expect(findManagerPage(page)?.actions).toEqual([
      { label, href: `${page}?add=1`, primary: true, icon: 'plus' },
    ]);
  });
});

describe('the bar above a tenant’s page', () => {
  it.each([
    ['/home', null, '/home'],
    ['/pay', 'Payments', '/home'],
    ['/pay/autopay', 'Autopay', '/pay'],
    ['/pay/methods', 'Payment methods', '/pay'],
    ['/pay/methods/test', 'Payment methods', '/pay'],
    ['/condition', 'Condition', '/home'],
    ['/lease', 'Lease', '/home'],
    ['/repairs', 'Repairs', '/home'],
    ['/repairs/new', 'Report a repair', '/home'],
  ])('of %s says %s, and leads back to %s', (pathname, title, back) => {
    expect(tenantTitle(pathname)).toBe(title);
    expect(tenantBack(pathname)).toBe(back);
  });
});
