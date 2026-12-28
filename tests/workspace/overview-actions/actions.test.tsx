// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { WorkspaceHeader } from '@/components/workspace/WorkspaceHeader';
import { WorkspaceTabs } from '@/components/workspace/WorkspaceTabs';
import { FactsCard, PropertyFactsCard } from '@/components/workspace/Facts';
import { workspaceTabHref } from '@/components/workspace/routes';

const nav = vi.hoisted(() => ({ query: '', pathname: '/properties/p1' }));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(nav.query),
  usePathname: () => nav.pathname,
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('@/app/(manager)/properties/home-actions', () => ({}));

const scope = {
  propertyId: 'p1',
  propertyName: 'Cedar Row',
  propertyType: 'MULTI_UNIT',
  activeUnitCount: 2,
};
const units = [
  { id: 'u1', number: 'Townhome 1', isImplicit: false, status: 'OCCUPIED' },
  { id: 'u2', number: 'Townhome 2', isImplicit: false, status: 'VACANT' },
];
const facts = {
  number: 'Townhome 1',
  status: null,
  bedrooms: 2,
  bathrooms: 1.5,
  squareFeet: 900,
  floor: 1,
  listedRent: 1650,
  marketRent: 1725,
  amenities: ['Garage'],
  hasBalconyPatio: false,
};

afterEach(() => {
  cleanup();
  nav.query = '';
});

describe('overview actions', () => {
  it('has one property editor and one scoped Returns workspace entry', () => {
    nav.query = 'unit=u1';
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      },
    );
    render(
      <>
        <WorkspaceHeader scope={scope} units={units} />
        <WorkspaceTabs propertyId="p1" />
        <PropertyFactsCard
          initial={{
            name: 'Cedar Row',
            type: 'MULTI_UNIT',
            street: '9 Cedar Row',
            city: 'Austin',
            state: 'TX',
            postalCode: '78702',
            yearBuilt: 2000,
          }}
          address="9 Cedar Row"
          typeLabel="Multi-unit"
          unitSummary="2 units"
          owner="No owner"
        />
        <FactsCard unitId="u1" facts={facts} />
      </>,
    );
    expect(screen.getAllByRole('link', { name: 'Edit property' })).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'Edit property' }).getAttribute('href')).toBe(
      '/properties/p1/edit',
    );
    expect(screen.queryByRole('link', { name: 'Open ROI analysis' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Edit' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Edit unit' })).toBeTruthy();
    expect(
      within(screen.getByRole('navigation', { name: 'Workspace sections' }))
        .getByRole('link', { name: 'Returns' })
        .getAttribute('href'),
    ).toBe('/properties/p1/returns?unit=u1');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      'Cedar Row · Townhome 1',
    );
  });

  it('carries report dates across tabs without carrying one-shot flags', () => {
    expect(
      workspaceTabHref(
        'p1',
        'returns',
        'u 1',
        new URLSearchParams('period=CUSTOM&from=2026-01&to=2026-06&notice=saved'),
      ),
    ).toBe('/properties/p1/returns?unit=u%201&period=CUSTOM&from=2026-01&to=2026-06');
  });
});
