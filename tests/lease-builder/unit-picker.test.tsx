// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { UnitPicker, type PickerUnit } from '@/components/lease-builder/UnitPicker';
import { browserParts } from './fixture';

const unit = (id: string, property: string, name: string, rest: Partial<PickerUnit> = {}) => ({
  id,
  property,
  propertyId: property,
  name,
  status: 'VACANT',
  ...rest,
});
const units = [
  unit('m10', 'Maple Court', 'Unit 10', { status: 'OCCUPIED', lease: 'Until Jun 30, 2035' }),
  unit('m2', 'Maple Court', 'Unit 2', { draft: { id: 'draft', saved: 'Oct 21' } }),
  unit('e1', '18 Elm Street', 'Entire home', { status: 'OCCUPIED' }),
];
const names = () =>
  screen
    .getAllByRole('radio')
    .filter((radio) => radio.getAttribute('name') === 'unit')
    .map((radio) => radio.getAttribute('aria-label'));
const start = () => screen.getByRole('button', { name: 'Start lease' });

beforeEach(browserParts);
afterEach(cleanup);

describe('choosing a unit', () => {
  it('starts with the homes that have no lease and finds the rest', async () => {
    const user = userEvent.setup();
    render(<UnitPicker units={units} backHref="/leases" />);
    expect(names()).toEqual(['Maple Court · Unit 2']);
    await user.click(screen.getByRole('radio', { name: 'All units' }));
    // Unit 2 before Unit 10.
    expect(names()).toEqual([
      'Maple Court · Unit 2',
      'Maple Court · Unit 10',
      '18 Elm Street · Entire home',
    ]);
    expect(screen.getByText('Until Jun 30, 2035')).toBeTruthy();
    await user.click(screen.getByRole('radio', { name: 'Available units' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search units' }), 'elm');
    expect(names()).toEqual(['18 Elm Street · Entire home']);
    await user.type(screen.getByRole('searchbox', { name: 'Search units' }), 'zz');
    expect(screen.getByText('No units match “elmzz”')).toBeTruthy();
  });

  it('offers a saved draft and keeps it when a separate lease is started', async () => {
    const user = userEvent.setup();
    render(<UnitPicker units={units} backHref="/leases" />);
    expect(screen.getByText('Draft saved Oct 21')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Resume draft' })).toBeNull();
    await user.click(screen.getByRole('radio', { name: 'Maple Court · Unit 2' }));
    expect(screen.getByRole('link', { name: 'Resume draft' }).getAttribute('href')).toBe(
      '/leases/new?draft=draft',
    );
    expect(screen.getByRole('button', { name: 'Start a separate lease' })).toBeTruthy();
    expect(document.querySelector<HTMLInputElement>('input[name="fresh"]')?.value).toBe('1');
  });

  it('never starts a lease for a unit the list has stopped showing', async () => {
    const user = userEvent.setup();
    render(<UnitPicker units={units} backHref="/leases" />);
    const sent = vi.fn((event: Event) => event.preventDefault());
    document.querySelector('form')!.addEventListener('submit', sent);
    const search = screen.getByRole('searchbox', { name: 'Search units' });
    const chosen = () => new FormData(document.querySelector('form')!).get('unit');
    await user.click(screen.getByRole('radio', { name: 'Maple Court · Unit 2' }));
    expect(chosen()).toBe('m2');
    await user.type(search, 'elm{Enter}');
    expect(sent).not.toHaveBeenCalled();
    expect(chosen()).toBeNull();
    expect(screen.queryByRole('link', { name: 'Resume draft' })).toBeNull();
    // Back in sight, it is still the one that was chosen.
    await user.clear(search);
    expect(chosen()).toBe('m2');
  });

  it('shows the chosen unit even when it is occupied', () => {
    render(<UnitPicker units={units} backHref="/leases" initialUnit="m10" />);
    expect(screen.getByRole('radio', { name: 'Maple Court · Unit 10' })).toHaveProperty(
      'checked',
      true,
    );
    expect(start()).toHaveProperty('disabled', false);
  });

  it('keeps the page behind it out of reach and gives it back', () => {
    const sidebar = document.createElement('aside');
    sidebar.id = 'manager-sidebar';
    sidebar.inert = false;
    document.body.append(sidebar);
    const { unmount } = render(
      <UnitPicker
        units={[]}
        backHref="/leases"
        context={{ tenants: ['tenant-ux', 'tenant-too'], from: '2027-02-01' }}
      />,
    );
    expect(sidebar.inert).toBe(true);
    expect(start()).toHaveProperty('disabled', true);
    expect(screen.getByRole('status').textContent).toContain('No units yet');
    const kept = (name: string) =>
      [...document.querySelectorAll<HTMLInputElement>(`input[name="${name}"]`)].map(
        ({ value }) => value,
      );
    expect(kept('tenant')).toEqual(['tenant-ux', 'tenant-too']);
    expect(kept('from')).toEqual(['2027-02-01']);
    unmount();
    expect(sidebar.inert).toBe(false);
    sidebar.remove();
  });
});
