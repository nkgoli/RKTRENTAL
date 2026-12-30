// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ load: vi.fn(), saveInterest: vi.fn(), saveBuilding: vi.fn() }));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock('@/app/(manager)/taxes/actions', () => ({
  loadTaxesAction: mocks.load,
  saveInterestAction: mocks.saveInterest,
  saveBuildingAction: mocks.saveBuilding,
}));

import { TaxView } from '@/components/taxes/TaxView';
import { ToastProvider } from '@/components/ui';
import type { Taxes } from '@/lib/taxes/core';
import { pressButton } from '../press';
import { book, loan, TODAY } from './sample';

const taxes = (over: Partial<Taxes> = {}): Taxes => ({
  today: TODAY,
  first: '2024',
  books: [
    book({
      rent: { 2025: 2_400_000, 2026: 2_500_000 },
      costs: { 2025: { REPAIRS: 120_000, HOA: 36_000, OTHER: 9_000 }, 2026: { TAXES: 3_000_000 } },
      other: { 2025: [{ name: 'Rental permit', cents: 9_000 }] },
      improvements: { '2025-01': 3_300_000 },
      loans: [loan({ interest: { 2025: 1_100_000 } })],
    }),
    book({
      id: 'elm',
      name: '18 Elm Street',
      rent: { 2025: 1_800_000, 2026: 1_800_000 },
      loans: [loan({ id: 'old', rate: null }), loan({ id: 'new', lender: null })],
      buildingCents: null,
      rentedSince: null,
    }),
    book({ id: 'mill', name: 'Old Mill', archivedOn: '2025-03-04', rent: { 2025: 300_000 } }),
  ],
  ...over,
});

beforeEach(() => {
  vi.resetAllMocks();
  window.matchMedia = vi.fn((query: string) => ({
    matches: query === '(pointer: fine)',
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })) as unknown as typeof window.matchMedia;
  mocks.load.mockResolvedValue(taxes());
  mocks.saveInterest.mockResolvedValue({ saved: true });
  mocks.saveBuilding.mockResolvedValue({ saved: true });
});
afterEach(cleanup);

function show(address = '/taxes?year=2025', known = taxes()) {
  window.history.replaceState(null, '', address);
  return render(
    <ToastProvider>
      <TaxView taxes={known} />
    </ToastProvider>,
  );
}
const address = () => window.location.pathname + window.location.search;
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const beside = (name: string) => within(screen.getByRole('complementary', { name }));
const said = (row: HTMLElement) => [...row.children].map((cell) => cell.textContent);
const [table, sheet] = [0, 1].map(
  (index) => () => within(screen.getAllByRole('table')[index]).getAllByRole('row').map(said),
);

describe('a year for the tax return', () => {
  it('has a row for each property that had something in it', () => {
    show();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Taxes 2025');
    expect(table()).toEqual([
      ['Property', 'Received', 'Costs', 'Interest', 'Depreciation', 'Income'],
      ['Maple Court', '$24,000', '$1,650', '$11,000', '$13,150', '−$1,800'],
      ['18 Elm Street', '$18,000', '$0', 'Add', 'Add', '≈$6,205'],
      ['Old MillArchived', '$3,000', '$0', '$0', '$2,500', '$500'],
      ['All homes', '$45,000', '$1,650', '≈$22,795', '$15,650', '≈$4,905'],
    ]);
  });

  it('shows the lines of all homes beside them', () => {
    show();
    const all = beside('All homes');
    expect(all.getByText('≈$4,905 income')).toBeTruthy();
    expect(sheet()).toEqual([
      ['Line', 'Name', 'Amount'],
      ['3', 'Rents received', '$45,000'],
      ['12', 'Mortgage interest', '≈$22,795'],
      ['14', 'Repairs', '$1,200'],
      ['18', 'Depreciation', '$15,650'],
      ['', 'Building', '$14,500'],
      ['', 'Improvements', '$1,150'],
      ['19', 'Other', '$450'],
      ['', 'HOA fees', '$360'],
      ['', 'Rental permit', '$90'],
      ['20', 'Total expenses', '≈$40,095'],
      ['21', 'Income', '≈$4,905'],
    ]);
    // Nothing can be entered for all of them at once.
    expect(all.queryByRole('button')).toBeNull();
    expect(all.getByRole('link', { name: 'See costs' }).getAttribute('href')).toBe(
      '/money?when=2025',
    );
  });

  it('says what else came in with the rent', () => {
    const [maple, ...others] = taxes().books;
    const otherIncome = { 2025: [{ name: 'Laundry', cents: 90_000 }] };
    show('/taxes?year=2025', taxes({ books: [{ ...maple, otherIncome }, ...others] }));
    expect(table()[1].slice(0, 2)).toEqual(['Maple Court', '$24,900']);
    expect(sheet().slice(1, 4)).toEqual([
      ['3', 'Rents received', '$45,900'],
      ['', 'Rent', '$45,000'],
      ['', 'Laundry', '$900'],
    ]);
    expect(beside('All homes').getByText('≈$5,805 income')).toBeTruthy();
  });

  it('opens a property, and closes it again', async () => {
    show();
    await userEvent.click(screen.getByRole('link', { name: 'Maple Court' }));
    expect(address()).toBe('/taxes?year=2025&property=maple');
    const maple = beside('Maple Court');
    expect(maple.getByText('$1,800 loss')).toBeTruthy();
    expect(sheet().slice(-1)).toEqual([['21', 'Loss', '$1,800']]);
    expect(maple.getByRole('link', { name: 'See costs' }).getAttribute('href')).toBe(
      '/money?when=2025&property=maple',
    );
    await userEvent.click(screen.getByRole('link', { name: 'Old MillArchived' }));
    // Money knows nothing of a home that is archived.
    expect(beside('Old Mill').queryByRole('link')).toBeNull();
    await userEvent.click(button('Close'));
    expect(beside('All homes')).toBeTruthy();
  });

  it('goes from year to year, as far as there are records', async () => {
    show('/taxes');
    const heading = screen.getByRole('heading', { level: 1 });
    const download = screen.getByRole('link', { name: 'Download' });
    expect(heading.textContent).toBe('Taxes 2026 so far');
    expect(button('Later year')).toHaveProperty('disabled', true);
    // What was archived before has nothing in it any more.
    expect(table().map(([name]) => name)).toEqual([
      ...['Property', 'Maple Court', '18 Elm Street', 'All homes'],
    ]);
    await userEvent.click(button('Earlier year'));
    expect([heading.textContent, address()]).toEqual(['Taxes 2025', '/taxes?year=2025']);
    expect(download.getAttribute('href')).toBe('/taxes/export?year=2025');
    await userEvent.click(button('Earlier year'));
    expect(heading.textContent).toBe('Taxes 2024');
    expect(button('Earlier year')).toHaveProperty('disabled', true);
    await userEvent.click(button('Later year'));
    await userEvent.click(button('Later year'));
    expect(address()).toBe('/taxes');
  });

  it('is only about the property where there is one', async () => {
    show('/taxes?year=2025', taxes({ books: [taxes().books[0]] }));
    expect(table().map(([name]) => name)).toEqual(['Property', 'Maple Court']);
    await userEvent.click(beside('Maple Court').getByRole('button', { name: /^Depreciation/ }));
    expect(address()).toBe('/taxes?year=2025&property=maple');
    expect(screen.getByLabelText('Building value')).toBeTruthy();
  });
});

describe('what only the landlord knows', () => {
  const sent = (save: typeof mocks.saveInterest) => {
    const [id, data] = save.mock.lastCall as [string, FormData];
    return [id, Object.fromEntries(data)];
  };

  it('is asked for where it is missing', async () => {
    show();
    await userEvent.click(button('Add interest, 18 Elm Street'));
    expect(address()).toBe('/taxes?year=2025&property=elm');
    const elm = beside('18 Elm Street');
    expect(elm.getByRole('heading', { name: 'Mortgage interest 2025' })).toBeTruthy();
    const [old, recent] = elm.getAllByRole('textbox') as HTMLInputElement[];
    expect(elm.getByLabelText('Lone Oak Bank, since Feb 2024')).toBe(old);
    expect(elm.getByLabelText('Loan, since Feb 2024')).toBe(recent);
    expect(elm.getAllByText(/^On Form 1098/).map(({ textContent }) => textContent)).toEqual([
      'On Form 1098',
      'On Form 1098. Estimate: $11,795',
    ]);
    await userEvent.type(old, '9,000');
    mocks.load.mockResolvedValue(
      taxes({
        books: taxes().books.map((its) =>
          its.id === 'elm' ? { ...its, loans: [loan({ interest: { 2025: 900_000 } })] } : its,
        ),
      }),
    );
    await pressButton('Save interest');
    await screen.findByText('Interest saved');
    expect(sent(mocks.saveInterest)).toEqual([
      'elm',
      { year: '2025', 'interest-old': '9,000', 'interest-new': '' },
    ]);
    await waitFor(() => expect(table()[2][3]).toBe('$9,000'));
    expect(elm.queryByRole('textbox')).toBeNull();
  });

  it('can be put right, and shows what is wrong with it', async () => {
    show('/taxes?year=2025&property=maple');
    const maple = beside('Maple Court');
    await userEvent.click(maple.getByRole('button', { name: 'Depreciation, $13,150' }));
    expect(maple.getByLabelText('Building value')).toHaveProperty('value', '330,000.00');
    expect(maple.getByLabelText('Up for rent since')).toHaveProperty('value', '2020-01-10');
    mocks.saveBuilding.mockResolvedValue({ problems: { rentedSince: 'Enter a date.' } });
    await userEvent.clear(maple.getByLabelText('Up for rent since'));
    await pressButton('Save depreciation');
    expect(await maple.findByText('Enter a date.')).toBeTruthy();
    expect(sent(mocks.saveBuilding)).toEqual([
      'maple',
      { buildingValue: '330,000.00', rentedSince: '' },
    ]);
    expect(mocks.load).not.toHaveBeenCalled();
    await userEvent.click(maple.getByRole('button', { name: 'Cancel' }));
    expect(maple.queryByLabelText('Building value')).toBeNull();
  });

  it('ends where a home was given up, which can be before it was archived', async () => {
    show('/taxes?year=2025&property=maple');
    await userEvent.click(beside('Maple Court').getByRole('button', { name: /^Depreciation/ }));
    expect(screen.queryByLabelText('Up for rent until')).toBeNull();
    cleanup();
    show('/taxes?year=2025&property=mill');
    const mill = beside('Old Mill');
    await userEvent.click(mill.getByRole('button', { name: /^Depreciation/ }));
    const until = mill.getByLabelText<HTMLInputElement>('Up for rent until');
    expect(until.value).toBe('2025-03-04');
    await userEvent.clear(until);
    await userEvent.type(until, '2025-01-20');
    await pressButton('Save depreciation');
    await screen.findByText('Depreciation saved');
    expect(sent(mocks.saveBuilding)).toEqual([
      'mill',
      { buildingValue: '330,000.00', rentedSince: '2020-01-10', rentedUntil: '2025-01-20' },
    ]);
  });

  it('closes with the year it is about', async () => {
    show('/taxes?year=2025&property=maple');
    await userEvent.click(button('Mortgage interest, $11,000'));
    expect(screen.getByLabelText('Lone Oak Bank')).toHaveProperty('value', '11,000.00');
    await userEvent.click(button('Later year'));
    expect(screen.queryByLabelText('Lone Oak Bank')).toBeNull();
    expect(button(/^Mortgage interest, ≈/)).toBeTruthy();
  });
});
