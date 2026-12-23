// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  remove: vi.fn(),
  refresh: vi.fn(),
  replace: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/returns',
  useRouter: () => ({ refresh: mocks.refresh, replace: mocks.replace }),
}));
vi.mock('@/app/(manager)/returns/actions', () => ({
  saveExpenseAction: mocks.save,
  removeExpenseAction: mocks.remove,
}));

import type { ExpenseList, ExpenseView } from '@/components/returns/expense-view';
import { Expenses } from '@/components/returns/Expenses';
import { ToastProvider } from '@/components/ui';
import { localToday } from '@/lib/local-day';
import { pressButton } from '../press';

const elm = { id: 'elm', name: '18 Elm Street' };
const maple = { id: 'maple', name: 'Maple Court' };
const expense = (over: Partial<ExpenseView> = {}): ExpenseView => ({
  id: 'e1',
  propertyId: 'maple',
  propertyName: 'Maple Court',
  category: 'REPAIRS',
  amountCents: 125_050,
  day: '2026-12-15',
  date: 'Dec 15, 2026',
  upcoming: false,
  vendor: 'Lone Star Roofing',
  description: 'Gutters',
  ...over,
});
const listed = (expenses: ExpenseView[], over: Partial<ExpenseList> = {}): ExpenseList => ({
  expenses,
  total: expenses.length,
  page: 1,
  size: 10,
  long: false,
  category: null,
  search: '',
  asked: {},
  from: '2026-01-01',
  before: null,
  ...over,
});
const byCategory = [
  { category: 'REPAIRS', label: 'Repairs and maintenance', amountCents: 300_000 },
  { category: 'TAXES', label: 'Property taxes', amountCents: 100_000 },
];
const show = (
  expenses: ExpenseView[],
  over: Partial<ExpenseList> = {},
  props: Partial<Parameters<typeof Expenses>[0]> = {},
) =>
  render(
    <ToastProvider>
      <Expenses
        list={listed(expenses, over)}
        byCategory={byCategory}
        properties={[elm, maple]}
        path="/returns"
        params={{ period: '12M' }}
        {...props}
      />
    </ToastProvider>,
  );

beforeEach(() => {
  vi.resetAllMocks();
  mocks.save.mockResolvedValue({ saved: true });
  mocks.remove.mockResolvedValue(undefined);
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
  };
  window.history.replaceState(null, '', '/returns?period=12M');
});
afterEach(cleanup);

const table = () => screen.getByRole('table', { name: 'Expenses' });
const rows = () =>
  within(table())
    .getAllByRole('row')
    .map((row) => [...row.children].map((cell) => cell.textContent).join(' | '));
const categories = () =>
  within(screen.getByRole('list', { name: 'Expenses by category' })).getAllByRole('link');
const dialog = () => screen.getByRole('dialog', { name: /expense$/ });
const field = (name: RegExp | string) => within(dialog()).getByLabelText<HTMLInputElement>(name);
const press = (name: string) => pressButton(name, dialog());
const sent = () => Object.fromEntries(mocks.save.mock.lastCall![1] as FormData);

describe('the expenses of a range', () => {
  it('are listed one by one below the totals', () => {
    show([
      expense({ id: 'e2', day: '2027-02-01', date: 'Feb 1, 2027', upcoming: true, vendor: null }),
      expense(),
      expense({ id: 'e3', category: 'OTHER', vendor: null, description: null }),
    ]);
    expect(screen.getByText('$4,000 total')).toBeTruthy();
    expect(rows()).toEqual([
      'Date | Category | Details | Property | Amount | ',
      'Feb 1, 2027Upcoming | Repairs and maintenance | Gutters | Maple Court | $1,250.50 | Edit',
      'Dec 15, 2026 | Repairs and maintenance | Lone Star Roofing\u00a0· Gutters | Maple Court | $1,250.50 | Edit',
      'Dec 15, 2026 | Other (admin, landscaping) |  | Maple Court | $1,250.50 | Edit',
    ]);
    // Everything fits, so there is nothing to look for or to turn.
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(screen.queryByRole('navigation')).toBeNull();
  });

  it('leave out columns that say nothing', () => {
    show([expense({ vendor: null, description: null })], {}, { propertyId: 'maple' });
    expect(rows()[0]).toBe('Date | Category | Amount | ');
  });

  it('go by category, and back to all of them', () => {
    show([expense()], { page: 3, search: 'roof', asked: { q: 'roof' } });
    expect(categories().map((link) => link.getAttribute('href'))).toEqual([
      '/returns?period=12M&q=roof&category=REPAIRS',
      '/returns?period=12M&q=roof&category=TAXES',
    ]);
    cleanup();

    show([expense()], { category: 'REPAIRS', asked: { category: 'REPAIRS' } });
    const [repairs, taxes] = categories();
    expect(repairs.getAttribute('href')).toBe('/returns?period=12M');
    expect(repairs.getAttribute('aria-current')).toBe('true');
    expect(repairs.getAttribute('aria-label')).toBe('Repairs and maintenance, show all');
    expect(taxes.getAttribute('href')).toBe('/returns?period=12M&category=TAXES');
    expect(taxes.getAttribute('aria-current')).toBeNull();
  });

  it('keep a chosen category that nothing was spent on', () => {
    show([], { category: 'UTILITIES', asked: { category: 'UTILITIES' } });
    expect(categories().at(-1)!.textContent).toBe('Utilities');
    expect(categories().at(-1)!.getAttribute('href')).toBe('/returns?period=12M');
    expect(screen.getByText('No matches.')).toBeTruthy();
  });

  it('come ten at a time', () => {
    show([expense()], {
      total: 34,
      page: 2,
      long: true,
      category: 'REPAIRS',
      asked: { category: 'REPAIRS' },
    });
    expect(screen.getByRole('searchbox', { name: 'Search expenses' })).toBeTruthy();
    expect(screen.getByText('11–20 of 34 expenses')).toBeTruthy();
    const pages = within(screen.getByRole('navigation')).getAllByRole('link');
    expect(pages.map((link) => link.getAttribute('href'))).toEqual([
      '/returns?period=12M&category=REPAIRS',
      '/returns?period=12M&category=REPAIRS&page=3',
    ]);
  });

  it('say so when there are none', () => {
    show([], {}, { byCategory: [] });
    expect(screen.getByText('No expenses this period.')).toBeTruthy();
    expect(screen.queryByRole('list')).toBeNull();
    expect(screen.queryByRole('table')).toBeNull();
  });
});

describe('a new expense', () => {
  const add = () => userEvent.click(screen.getByRole('button', { name: '+ Add expense' }));

  it('is asked for in full, with nothing chosen for the manager but today', async () => {
    show([]);
    await add();
    const choices = (name: string) =>
      within(field(name))
        .getAllByRole('option')
        .map((option) => option.textContent);
    expect(choices('Property')).toEqual(['Choose a property', '18 Elm Street', 'Maple Court']);
    expect(choices('Category')).toHaveLength(7);
    expect([field('Property').value, field('Category').value]).toEqual(['', '']);
    expect(field('Date').value).toBe(localToday());
    await userEvent.selectOptions(field('Property'), 'elm');
    await userEvent.selectOptions(field('Category'), 'UTILITIES');
    await userEvent.type(field('Amount'), '88.20');
    await userEvent.type(field(/^Vendor/), 'City Water');
    await press('Add expense');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(mocks.save).toHaveBeenCalledExactlyOnceWith(null, expect.any(FormData));
    expect(sent()).toEqual({
      propertyId: 'elm',
      category: 'UTILITIES',
      amount: '88.20',
      occurredOn: localToday(),
      vendor: 'City Water',
      description: '',
    });
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(mocks.replace).not.toHaveBeenCalled();
    expect(screen.getByText('Expense added')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Show' })).toBeNull();
  });

  it('is for the property on the page, unless another is chosen', async () => {
    show([], {}, { propertyId: 'maple' });
    await add();
    expect(field('Property').value).toBe('maple');
    cleanup();

    show([], {}, { properties: [maple], propertyId: 'maple' });
    await add();
    expect(within(dialog()).queryByLabelText('Property')).toBeNull();
    expect(within(dialog()).getByText('Maple Court')).toBeTruthy();
    await press('Add expense');
    expect(sent()).toMatchObject({ propertyId: 'maple' });
  });

  it('says what is wrong next to the field and keeps the entries', async () => {
    mocks.save.mockResolvedValue({
      problems: { category: 'Choose a category.', amount: 'Enter an amount.' },
    });
    show([]);
    await add();
    await userEvent.type(field(/^Vendor/), 'City Water');
    await press('Add expense');
    await waitFor(() => expect(document.activeElement).toBe(field('Category')));
    expect(within(dialog()).getByText('Enter an amount.')).toBeTruthy();
    expect(field(/^Vendor/).value).toBe('City Water');
    expect(mocks.refresh).not.toHaveBeenCalled();

    mocks.save.mockResolvedValue({ problems: {}, message: 'This property was removed.' });
    await press('Add expense');
    expect(await screen.findByText('This property was removed.')).toBeTruthy();
    mocks.save.mockRejectedValue(new Error('offline'));
    await press('Add expense');
    expect(await screen.findByText('The expense could not be saved. Try again.')).toBeTruthy();
  });

  it('opens by link, once', async () => {
    window.history.replaceState(null, '', '/returns?property=maple&add=1#expenses');
    show([], {}, { propertyId: 'maple', adding: true });
    await press('Cancel');
    expect(screen.queryByRole('dialog')).toBeNull();
    const { pathname, search, hash } = window.location;
    expect(pathname + search + hash).toBe('/returns?property=maple#expenses');
  });

  describe('that is not in this list', () => {
    const later = `${new Date().getUTCFullYear() + 2}-03-05`;
    const entered = async (
      values: { property?: string; category?: string; day?: string },
      over: Partial<ExpenseList> = {},
      props: Partial<Parameters<typeof Expenses>[0]> = {},
    ) => {
      show([], over, {
        propertyId: 'maple',
        params: { period: '12M', property: 'maple' },
        ...props,
      });
      await add();
      await userEvent.selectOptions(field('Property'), values.property ?? 'maple');
      await userEvent.selectOptions(field('Category'), values.category ?? 'TAXES');
      await userEvent.clear(field('Date'));
      await userEvent.type(field('Date'), values.day ?? '2026-05-04');
      await press('Add expense');
      await screen.findByText('Expense added');
      return screen.queryByRole('link', { name: 'Show' })?.getAttribute('href') ?? null;
    };

    /** One page of many, from its first day back to its last one. */
    const days = (first: string, last: string): Partial<ExpenseList> => ({
      expenses: [expense({ id: 'first', day: first }), expense({ id: 'last', day: last })],
      total: 40,
      size: 2,
      long: true,
    });

    it.each<
      [
        string,
        Parameters<typeof entered>[0],
        Partial<ExpenseList>,
        Parameters<typeof entered>[2],
        string | null,
      ]
    >([
      ['is in it', {}, {}, {}, null],
      [
        'is for another property',
        { property: 'elm' },
        {},
        {},
        '/properties/elm/returns?period=CUSTOM&from=2026-05&to=2026-05#expenses',
      ],
      ['is for one of all', { property: 'elm' }, {}, { propertyId: undefined }, null],
      [
        'is from before it',
        { day: '2025-12-31' },
        {},
        {},
        '/properties/maple/returns?period=CUSTOM&from=2025-12&to=2025-12#expenses',
      ],
      [
        'is from after it',
        { day: '2026-07-01' },
        { before: '2026-07-01' },
        {},
        '/properties/maple/returns?period=CUSTOM&from=2026-07&to=2026-07#expenses',
      ],
      ['is still to come', { day: later }, {}, {}, null],
      [
        'is still to come, and the list is of the past',
        { day: later },
        { before: '2026-07-01' },
        {},
        '/properties/maple/returns#expenses',
      ],
      ['is of the chosen category', {}, { category: 'TAXES' }, {}, null],
      [
        'is of another category',
        {},
        { category: 'REPAIRS' },
        {},
        '/properties/maple/returns?period=CUSTOM&from=2026-05&to=2026-05#expenses',
      ],
      [
        'may not be what was looked for',
        {},
        { search: 'roof' },
        {},
        '/properties/maple/returns?period=CUSTOM&from=2026-05&to=2026-05#expenses',
      ],
      ['is on this page', {}, days('2026-06-10', '2026-05-04'), {}, null],
      [
        'is on a later page',
        {},
        days('2026-06-10', '2026-05-05'),
        {},
        '/properties/maple/returns?period=CUSTOM&from=2026-05&to=2026-05#expenses',
      ],
      ['is on this later page', {}, { ...days('2026-05-05', '2026-04-01'), page: 2 }, {}, null],
      [
        'is on an earlier page',
        {},
        { ...days('2026-05-04', '2026-04-01'), page: 2 },
        {},
        '/properties/maple/returns?period=CUSTOM&from=2026-05&to=2026-05#expenses',
      ],
    ])('is within reach: %s', async (_name, values, over, props, href) => {
      expect(await entered(values, over, props)).toBe(href);
    });
  });
});

describe('an entered expense', () => {
  const edit = () =>
    userEvent.click(
      screen.getByRole('button', {
        name: 'Edit Repairs and maintenance, $1,250.50, Dec 15, 2026, Maple Court',
      }),
    );

  it('is still where it was when its day is the same', async () => {
    show([expense()], { page: 2, total: 30, long: true });
    await edit();
    await press('Save');
    expect(await screen.findByText('Expense saved')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Show' })).toBeNull();
  });

  it('can be put right in every part', async () => {
    show([expense()]);
    await edit();
    expect(
      ['Property', 'Category', 'Amount', 'Date', /^Vendor/, /^Description/].map(
        (name) => field(name).value,
      ),
    ).toEqual(['maple', 'REPAIRS', '1,250.50', '2026-12-15', 'Lone Star Roofing', 'Gutters']);
    await userEvent.selectOptions(field('Property'), 'elm');
    await userEvent.clear(field('Amount'));
    await userEvent.type(field('Amount'), '125.05');
    await userEvent.clear(field(/^Vendor/));
    await press('Save');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(mocks.save).toHaveBeenCalledExactlyOnceWith('e1', expect.any(FormData));
    expect(sent()).toEqual({
      propertyId: 'elm',
      category: 'REPAIRS',
      amount: '125.05',
      occurredOn: '2026-12-15',
      vendor: '',
      description: 'Gutters',
    });
    expect(screen.getByText('Expense saved')).toBeTruthy();
  });

  it('is removed only after a yes', async () => {
    show([expense()]);
    await edit();
    await press('Remove');
    const confirm = () => screen.getByRole('dialog', { name: 'Remove this expense?' });
    expect(within(confirm()).getByText('$1,250.50 · Dec 15, 2026')).toBeTruthy();
    await userEvent.click(within(confirm()).getByRole('button', { name: 'Cancel' }));
    expect(mocks.remove).not.toHaveBeenCalled();
    await press('Remove');
    await userEvent.click(within(confirm()).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(mocks.remove).toHaveBeenCalledExactlyOnceWith('e1'));
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalledOnce());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByText('Expense removed')).toBeTruthy();
  });

  it('stays when removing it fails', async () => {
    mocks.remove.mockRejectedValue(new Error('offline'));
    show([expense()]);
    await edit();
    await press('Remove');
    await userEvent.click(
      within(screen.getByRole('dialog', { name: 'Remove this expense?' })).getByRole('button', {
        name: 'Remove',
      }),
    );
    expect(await screen.findByText('The expense could not be removed. Try again.')).toBeTruthy();
    expect(dialog()).toBeTruthy();
  });
});
