// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { UnitPicker, type PickerUnit } from '@/components/lease-editor/UnitPicker';
import { browserParts } from './fixture';

const unit = (id: string, property: string, no: string, rest: Partial<PickerUnit> = {}) => ({
  id,
  property,
  no,
  status: 'VACANT',
  ...rest,
});
const units = [
  unit('m10', 'Maple Court', '10', { status: 'OCCUPIED', lease: 'Until Jun 30, 2035' }),
  unit('m2', 'Maple Court', '2', { draft: { id: 'draft', saved: 'Oct 21' } }),
  unit('m3', 'Maple Court', '3', { status: 'TURNOVER' }),
  unit('e1', '18 Elm Street', '', { status: 'OCCUPIED' }),
];
/** The homes listed, without the second way for one with a draft. */
const names = () =>
  within(screen.getByRole('list', { name: 'Homes' }))
    .getAllByRole('listitem')
    .map((row) => within(row).getAllByRole('link')[0].getAttribute('aria-label'));
const to = (name: string) => screen.getByRole('link', { name }).getAttribute('href');
const search = () => screen.getByRole('searchbox', { name: 'Search homes' });

beforeEach(browserParts);
afterEach(cleanup);

describe('choosing a home', () => {
  it('starts with the homes that have no lease and finds the rest', async () => {
    const user = userEvent.setup();
    render(<UnitPicker units={units} backHref="/leasing" />);
    expect(names()).toEqual(['Maple Court 2, resume draft', 'Maple Court 3']);
    await user.click(screen.getByRole('button', { name: 'All 4' }));
    // By building, and 2 before 10.
    expect(names()).toEqual([
      '18 Elm Street',
      'Maple Court 2, resume draft',
      'Maple Court 3',
      'Maple Court 10',
    ]);
    expect(screen.getByText('Until Jun 30, 2035')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Available 2' }));
    // A search looks everywhere.
    await user.type(search(), 'elm');
    expect(names()).toEqual(['18 Elm Street']);
    await user.type(search(), 'zz');
    expect(screen.getByRole('status').textContent).toBe('Nothing found');
  });

  it('leads to a lease for the home, with what it was going to be started with', () => {
    render(
      <UnitPicker
        units={units}
        backHref="/leasing"
        context={{ tenants: ['tenant-ux', 'tenant-too'], from: '2027-02-01' }}
      />,
    );
    expect(to('Maple Court 3')).toBe(
      '/leases/new?unit=m3&tenant=tenant-ux&tenant=tenant-too&from=2027-02-01',
    );
  });

  it('leads to a saved draft first and keeps it when a separate lease is started', () => {
    render(<UnitPicker units={units} backHref="/leasing" />);
    expect(screen.getByText('Draft saved Oct 21')).toBeTruthy();
    expect(to('Maple Court 2, resume draft')).toBe('/leases/new?draft=draft');
    expect(to('Start a separate lease for Maple Court 2')).toBe('/leases/new?unit=m2&fresh=1');
  });

  it('asks what to do about the draft of the home that was asked for', () => {
    render(
      <UnitPicker
        units={units}
        backHref="/leasing"
        initialUnit="m2"
        context={{ applicant: 'app' }}
      />,
    );
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Maple Court 2 has a draft');
    expect(screen.getByText('Saved Oct 21')).toBeTruthy();
    expect(to('Resume draft')).toBe('/leases/new?draft=draft');
    expect(to('Start a separate lease')).toBe('/leases/new?unit=m2&applicant=app&fresh=1');
    expect(screen.queryByRole('list', { name: 'Homes' })).toBeNull();
  });

  it('keeps the page behind it out of reach and gives it back', () => {
    const app = document.createElement('nav');
    document.body.append(app);
    const { unmount } = render(<UnitPicker units={[]} backHref="/leasing" />);
    expect(app.hasAttribute('inert')).toBe(true);
    expect(screen.getByRole('status').textContent).toBe('No homes yet');
    expect(to('Add a home')).toBe('/properties/new');
    expect(to('Close')).toBe('/leasing');
    unmount();
    expect(app.hasAttribute('inert')).toBe(false);
    app.remove();
  });
});
