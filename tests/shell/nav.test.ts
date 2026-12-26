import { describe, expect, it } from 'vitest';
import {
  ADD,
  findManagerPage,
  MANAGER_PAGES,
  placeOf,
  PLACES,
  tenantBack,
  tenantTitle,
} from '@/components/shell/nav';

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
    expect(findManagerPage('/notifications')?.label).toBe('Reminders');
    expect(findManagerPage('/notifications/automatic')?.label).toBe('Automatic emails');
    expect(findManagerPage('/payments')?.label).toBe('Payments');
    expect(findManagerPage('/payments/settings')?.label).toBe('Payment settings');
  });
});

describe('what can be added', () => {
  it('is a payment, a repair, a cost, a tenant, a lease or a home', () => {
    expect(ADD.map(({ label }) => label)).toEqual([
      'Payment',
      'Repair',
      'Cost',
      'Tenant',
      'Lease',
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

  it('is an owner on the page of the owners', () => {
    expect(findManagerPage('/owners')).toMatchObject({
      place: 'account',
      actions: [{ label: 'Add owner', href: '/owners?add=1', primary: true, icon: 'plus' }],
    });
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
