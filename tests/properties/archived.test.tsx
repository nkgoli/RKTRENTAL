// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ guard: vi.fn(), properties: vi.fn(), units: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('@/app/(manager)/properties/home-actions', () => ({}));
vi.mock('@/components/shell/PageHeader', () => ({
  PageHeader: ({ title }: { title: string }) => <h1>{title}</h1>,
}));
vi.mock('@/lib/auth/access', () => ({ requireManagerRole: mocks.guard }));
vi.mock('@/lib/properties/data', () => ({
  propertiesDb: (organizationId: string) => ({
    listProperties: (how: object) => mocks.properties(organizationId, how),
    listArchivedUnits: () => mocks.units(organizationId),
  }),
}));

import ArchivedPage from '@/app/(manager)/properties/archived/page';
import { ToastProvider } from '@/components/ui';

const birch = {
  ...{ id: 'birch', name: 'Birch House', unitCount: 1, street: '12 Birch Rd', city: 'Austin' },
  ...{ state: 'TX', postalCode: '78704' },
};
const units = [
  { id: 'u3', number: '3A', property: { id: 'maple', name: 'Maple Court' } },
  { id: 'u9', number: 'Townhome 9', property: { id: 'cedar', name: 'Cedar Row' } },
];
beforeEach(() => {
  mocks.guard.mockResolvedValue({ organizationId: 'own' });
  mocks.properties.mockResolvedValue({ properties: [birch] });
  mocks.units.mockResolvedValue(units);
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const show = async () => render(<ToastProvider>{await ArchivedPage()}</ToastProvider>);
const rows = (name: string) =>
  within(screen.getByRole('table', { name }))
    .getAllByRole('row')
    .slice(1)
    .map((row) => [
      ...[...row.children].map(({ textContent }) => textContent!.replaceAll('\u00a0', ' ')),
      within(row).getByRole('link').getAttribute('href'),
      within(row).getByRole('button').getAttribute('aria-label'),
    ]);

describe('what was put away', () => {
  it('stands in one place, still opens, and can be brought back', async () => {
    await show();
    expect(mocks.properties).toHaveBeenCalledWith('own', { filter: 'archived' });
    expect(mocks.units).toHaveBeenCalledWith('own');
    expect(rows('Archived buildings')).toEqual([
      [
        ...['Birch House', '12 Birch Rd, Austin TX 78704', '1', 'Restore'],
        ...['/properties/birch', 'Restore Birch House'],
      ],
    ]);
    // Each unit names its building, for two may have the same number.
    expect(rows('Archived units')).toEqual([
      [
        ...['Unit 3A', 'Maple Court', 'Restore'],
        ...['/properties/maple?unit=u3', 'Restore Unit 3A, Maple Court'],
      ],
      [
        ...['Townhome 9', 'Cedar Row', 'Restore'],
        ...['/properties/cedar?unit=u9', 'Restore Townhome 9, Cedar Row'],
      ],
    ]);
  });

  it('is only what there is of it', async () => {
    mocks.properties.mockResolvedValue({ properties: [] });
    await show();
    expect(screen.queryByRole('heading', { name: 'Buildings' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Units' })).toBeTruthy();
    cleanup();
    mocks.properties.mockResolvedValue({ properties: [birch] });
    mocks.units.mockResolvedValue([]);
    await show();
    expect(screen.queryByRole('heading', { name: 'Units' })).toBeNull();
    cleanup();
    mocks.properties.mockResolvedValue({ properties: [] });
    await show();
    expect(screen.getByRole('heading', { name: 'Nothing archived' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Homes' }).getAttribute('href')).toBe('/properties');
    expect(screen.queryByRole('table')).toBeNull();
  });
});
