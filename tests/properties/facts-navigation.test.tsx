// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PropertyFactsCard } from '@/components/workspace/Facts';
import { WorkspaceHeader } from '@/components/workspace/WorkspaceHeader';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/properties/saved-home',
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('@/app/(manager)/properties/home-actions', () => ({}));
afterEach(cleanup);

it('offers one dedicated property editor in the header and read-only property facts', () => {
  render(
    <>
      <WorkspaceHeader
        scope={{
          propertyId: 'saved-home',
          propertyName: 'Saved home',
          propertyType: 'MULTI_UNIT',
          activeUnitCount: 2,
        }}
        units={[]}
      />
      <PropertyFactsCard
        initial={{
          name: 'Saved home',
          type: 'MULTI_UNIT',
          street: '1 Main',
          city: 'Austin',
          state: 'TX',
          postalCode: '78701',
          yearBuilt: 2001,
        }}
        address="1 Main"
        typeLabel="Multi-unit"
        unitSummary="2 units"
        owner="No owner"
      />
    </>,
  );
  expect(screen.getAllByRole('link', { name: 'Edit property' })).toHaveLength(1);
  expect(screen.getByRole('link', { name: 'Edit property' }).getAttribute('href')).toBe(
    '/properties/saved-home/edit',
  );
  expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  expect(screen.queryByRole('link', { name: 'Edit' })).toBeNull();
  expect(document.querySelector('form')).toBeNull();
});

it('says of a building only what it has', () => {
  const said = (has: { hasSharedLaundry?: boolean; isFloodZone?: boolean }) => {
    cleanup();
    render(
      <PropertyFactsCard
        initial={{
          ...{ name: 'Saved home', type: 'MULTI_UNIT', street: '1 Main', city: 'Austin' },
          ...{ state: 'TX', postalCode: '78701', yearBuilt: 2001 },
          ...has,
        }}
      />,
    );
    return [...document.querySelectorAll('dl > div')].map((row) => row.textContent);
  };
  expect(said({})).toEqual(['Year built2001']);
  expect(said({ hasSharedLaundry: false, isFloodZone: false })).toEqual(['Year built2001']);
  expect(said({ hasSharedLaundry: true, isFloodZone: false })).toEqual([
    'Year built2001',
    'Shared laundryYes',
  ]);
  expect(said({ isFloodZone: true })).toEqual(['Year built2001', 'Flood zoneYes']);
});
