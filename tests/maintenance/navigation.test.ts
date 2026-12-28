import { describe, expect, it } from 'vitest';
import {
  maintenanceReturn,
  newRepairHref,
  repairHref,
  returnLabel,
  returnText,
} from '@/lib/maintenance/navigation';

describe('the way back from a repair', () => {
  it('leads only to pages that show repairs', () => {
    for (const url of [
      ...[undefined, '', 'https://example.com', '//evil', '/maintenance-evil', '/properties/p'],
      ...['/properties/p/maintenance-evil', '/tenants', '/tenants/t/evil', '/maintenance\\evil'],
      ...['/payments', '/tenants/\\evil.example'],
    ])
      expect(maintenanceReturn(url)).toBe('/maintenance');
    for (const url of [
      ...['/maintenance?status=NEW', '/maintenance#request-r', '/dashboard', '/properties?home=u'],
      ...['/properties/p/maintenance?unit=u', '/tenants/t?returnTo=%2Ftenants'],
    ])
      expect(maintenanceReturn(url)).toBe(url);
  });

  it.each([
    ['/maintenance?status=NEW', 'Repairs'],
    ['/properties/p/maintenance', 'Repairs'],
    ['/properties?home=u', 'Homes'],
    ['/dashboard', 'Today'],
    ['/tenants/t', 'Tenant'],
  ])('is called what %s is: %s', (url, name) => {
    expect(returnLabel(url)).toBe(name);
    expect(returnText(url)).toBe(`Back to ${name.toLowerCase()}`);
  });
});

it('finds a repair by its id alone, wherever it is by now', () => {
  expect(repairHref('r/1')).toBe('/maintenance/r%2F1/edit?returnTo=%2Fmaintenance');
  expect(repairHref('r', '/tenants/t#x')).toBe('/maintenance/r/edit?returnTo=%2Ftenants%2Ft%23x');
});

it('opens the form for a new one with what is known', () => {
  const asked = (address: string) => {
    const { pathname, searchParams } = new URL(address, 'http://localhost');
    return [pathname, Object.fromEntries(searchParams)];
  };
  expect(asked(newRepairHref())).toEqual(['/maintenance/new', { returnTo: '/maintenance' }]);
  expect(
    asked(newRepairHref({ propertyId: 'p', unitId: 'u', tenantId: 't' }, '/tenants/t')),
  ).toEqual([
    '/maintenance/new',
    { returnTo: '/tenants/t', propertyId: 'p', unitId: 'u', tenantId: 't' },
  ]);
  expect(asked(newRepairHref({ propertyId: 'p', whole: true }))).toEqual([
    '/maintenance/new',
    { returnTo: '/maintenance', propertyId: 'p', whole: '1' },
  ]);
});
