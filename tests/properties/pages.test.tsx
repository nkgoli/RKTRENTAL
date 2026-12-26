// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { directoryReturn } from '@/app/(manager)/properties/navigation';
import NewPropertyPage from '@/app/(manager)/properties/new/page';
import EditPropertyPage from '@/app/(manager)/properties/[id]/edit/page';
import HomesPage from '@/app/(manager)/properties/page';
const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  redirect: vi.fn((url: string) => {
    throw Error(url);
  }),
}));
vi.mock('@/components/shell/PageHeader', () => ({ PageHeader: ({ title, back }: { title: string; back: { href: string; label: string } }) => <header><h1>{title}</h1><a href={back.href}>Back to {back.label}</a></header> }));
vi.mock('@/lib/auth/access', () => ({
  requireTeam: async () => ({ organizationId: 'own', role: 'MANAGER' }),
  requireManagerRole: async () => ({ organizationId: 'own', role: 'MANAGER' }),
}));
vi.mock('next/navigation', () => ({
  redirect: mocks.redirect,
  notFound: () => {
    throw Error('not found');
  },
}));
vi.mock('@/lib/properties/data', () => ({
  propertiesDb: () => ({ listOwners: async () => [], getProperty: mocks.get }),
}));
vi.mock('@/app/(manager)/properties/_components/PropertyForm', () => ({
  PropertyForm: ({ cancelHref, initial }: { cancelHref: string; initial?: { name: string } }) => (
    <form aria-label="Property form">
      <a href={cancelHref}>Cancel</a>
      <span>{initial?.name}</span>
    </form>
  ),
}));
afterEach(cleanup);
it('renders dedicated Add and Edit forms with appropriate return navigation', async () => {
  render(
    await NewPropertyPage({
      searchParams: Promise.resolve({ returnTo: '/properties?filter=multi' }),
    }),
  );
  expect(screen.getByRole('heading', { name: 'New home' })).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Cancel' }).getAttribute('href')).toBe(
    '/properties?filter=multi',
  );
  cleanup();
  mocks.get.mockResolvedValue({ id: 'a', name: 'Existing home', units: [], owner: null });
  render(await EditPropertyPage({ params: Promise.resolve({ id: 'a' }) }));
  expect(screen.getByRole('heading', { name: 'Edit property' })).toBeTruthy();
  expect(screen.getByText('Existing home', { selector: 'span' })).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Cancel' }).getAttribute('href')).toBe('/properties/a');
});
it.each([
  [{ add: '1' }, '/properties/new?returnTo=%2Fproperties'],
  [{ filter: 'archived' }, '/properties/archived'],
  [{ filter: 'vacancies' }, '/properties?only=vacant'],
])('leads the old address %j to its new one', async (asked, address) => {
  const nothing = { add: undefined, filter: undefined, notice: undefined };
  await expect(
    HomesPage({ searchParams: Promise.resolve({ ...nothing, ...asked }) }),
  ).rejects.toThrow(address);
  expect(mocks.redirect).toHaveBeenLastCalledWith(address);
});
it('leads back to Today from the first steps of a new landlord', async () => {
  render(
    await NewPropertyPage({ searchParams: Promise.resolve({ returnTo: '/dashboard' }) }),
  );
  expect(screen.getByRole('link', { name: 'Back to Today' }).getAttribute('href')).toBe(
    '/dashboard',
  );
  expect(directoryReturn('/dashboard?notice=x')).toBe('/properties');
});
it('limits return navigation to the homes and removes stale add flags', () => {
  expect(directoryReturn('https://elsewhere.test')).toBe('/properties');
  expect(directoryReturn('//elsewhere.test')).toBe('/properties');
  expect(directoryReturn('/properties?view=list&add=1&q=Oak')).toBe('/properties?q=Oak&view=list');
});
