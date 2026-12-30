// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  remove: vi.fn(),
  change: vi.fn(),
  stop: vi.fn(),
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
  saveRepeatingAction: mocks.change,
  stopRepeatingAction: mocks.stop,
}));

import { Entries } from '@/components/returns/Entries';
import type { EntryList } from '@/components/returns/entry-list';
import { ToastProvider } from '@/components/ui';
import type { ExpenseView, RepeatingView } from '@/lib/expenses/view';
import { localToday } from '@/lib/local-day';
import { pressButton } from '../press';

const elm = { id: 'elm', name: '18 Elm Street' };
const maple = { id: 'maple', name: 'Maple Court' };
const expense = (over: Partial<ExpenseView> = {}): ExpenseView => ({
  id: 'e1',
  propertyId: 'maple',
  propertyName: 'Maple Court',
  unitId: null,
  unitNumber: null,
  category: 'REPAIRS',
  amountCents: 125_050,
  day: '2026-12-15',
  date: 'Dec 15, 2026',
  upcoming: false,
  vendor: 'Lone Star Roofing',
  description: 'Gutters',
  repeatingCostId: null,
  receipts: [],
  ...over,
});
const dues: RepeatingView = {
  id: 'r1',
  propertyId: 'maple',
  propertyName: 'Maple Court',
  unitId: null,
  unitNumber: null,
  category: 'HOA',
  amountCents: 12_000,
  vendor: 'Maple HOA',
  description: null,
  everyMonths: 1,
  startsOn: '2026-10-01',
  nextOn: '2027-01-01',
  endsOn: null,
};
type ExpenseList = Extract<EntryList, { kind: 'cost' }>;
const listed = (entries: ExpenseView[], over: Partial<ExpenseList> = {}): ExpenseList => ({
  kind: 'cost',
  entries,
  repeating: [],
  total: entries.length,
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
const spent = [
  { category: 'REPAIRS', label: 'Repairs', amountCents: 300_000 },
  { category: 'TAXES', label: 'Property taxes', amountCents: 100_000 },
];
const show = (
  expenses: ExpenseView[],
  over: Partial<ExpenseList> = {},
  props: Partial<Parameters<typeof Entries>[0]> = {},
) =>
  render(
    <ToastProvider>
      <Entries
        list={listed(expenses, over)}
        byCategory={{ cost: spent, income: [] }}
        properties={[elm, maple]}
        path="/returns"
        params={{ period: '12M' }}
        {...props}
      />
    </ToastProvider>,
  );

beforeEach(() => {
  vi.resetAllMocks();
  mocks.save.mockResolvedValue({ saved: true, id: 'e9' });
  mocks.remove.mockResolvedValue(undefined);
  mocks.change.mockResolvedValue({ saved: true });
  mocks.stop.mockResolvedValue(undefined);
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
  };
  window.history.replaceState(null, '', '/returns?period=12M');
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const table = () => screen.getByRole('table', { name: 'Expenses' });
const rows = () =>
  within(table())
    .getAllByRole('row')
    .map((row) => [...row.children].map((cell) => cell.textContent).join(' | '));
const edits = () =>
  within(table())
    .getAllByRole('button', { name: /^Edit/ })
    .map((button) => button.getAttribute('aria-label'));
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
      'Feb 1, 2027Upcoming | Repairs | Gutters | Maple Court | $1,250.50 | Edit',
      'Dec 15, 2026 | Repairs | Lone Star Roofing\u00a0· Gutters | Maple Court | $1,250.50 | Edit',
      'Dec 15, 2026 | Other |  | Maple Court | $1,250.50 | Edit',
    ]);
    // Everything fits, so there is nothing to look for or to turn.
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(screen.queryByRole('navigation')).toBeNull();
  });

  it('say which home they are for, where they are for one', () => {
    const [court, own] = [expense(), expense({ id: 'e2', unitId: 'maple-4b', unitNumber: '4B' })];
    const places = () => rows().map((row) => row.split(' | ').at(-3));
    show([court, own]);
    expect(places()).toEqual(['Property', 'Maple Court', 'Maple Court 4B']);
    expect(edits()).toEqual([
      'Edit Repairs, $1,250.50, Dec 15, 2026, Maple Court',
      'Edit Repairs, $1,250.50, Dec 15, 2026, Maple Court 4B',
    ]);
    cleanup();
    // On the page of a property its name says nothing.
    show([court, own], {}, { propertyId: 'maple' });
    expect(places()).toEqual(['Home', '', '4B']);
    expect(edits()).toEqual([
      'Edit Repairs, $1,250.50, Dec 15, 2026',
      'Edit Repairs, $1,250.50, Dec 15, 2026, Unit 4B',
    ]);
    cleanup();
    show([court], {}, { propertyId: 'maple' });
    expect(rows()[0]).toBe('Date | Category | Details | Amount | ');
    cleanup();
    // And on the page of a home neither does the home.
    show([own], {}, { propertyId: 'maple', unitId: 'maple-4b' });
    expect(rows()[0]).toBe('Date | Category | Details | Amount | ');
    expect(edits()).toEqual(['Edit Repairs, $1,250.50, Dec 15, 2026']);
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
    expect(repairs.getAttribute('aria-label')).toBe('Repairs, show all');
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
    show([], {}, { byCategory: { cost: [], income: [] } });
    expect(screen.getByText('No expenses this period.')).toBeTruthy();
    expect(screen.queryByRole('list')).toBeNull();
    expect(screen.queryByRole('table')).toBeNull();
  });
});

describe('a new expense', () => {
  const add = () => userEvent.click(screen.getByRole('button', { name: 'Add expense' }));

  it('is asked for in full, with nothing chosen for the manager but today', async () => {
    show([]);
    await add();
    const choices = (name: string) =>
      within(field(name))
        .getAllByRole('option')
        .map((option) => option.textContent);
    expect(choices('Property')).toEqual(['Choose a property', '18 Elm Street', 'Maple Court']);
    expect(choices('Category')).toHaveLength(15);
    expect(choices('Repeats')).toEqual([
      'Never',
      'Every month',
      'Every 3 months',
      'Every 6 months',
      'Every year',
    ]);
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
      everyMonths: '',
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

  describe('for one of several homes', () => {
    const homes = [
      { id: 'maple-2', name: 'Unit 2' },
      { id: 'maple-4b', name: 'Unit 4B' },
    ];
    const court = { ...maple, homes };
    const oak = { id: 'oak', name: 'Oak Row', homes: [{ id: 'oak-1', name: 'Townhome 1' }] };
    const home = () => within(dialog()).queryByLabelText<HTMLSelectElement>('Home');
    const choices = () => [...home()!.options].map(({ textContent }) => textContent);

    it('asks which one, once its property is chosen', async () => {
      show([], {}, { properties: [elm, court, oak] });
      await add();
      expect(home()).toBeNull();
      await userEvent.selectOptions(field('Property'), 'maple');
      expect(choices()).toEqual(['Whole building', 'Unit 2', 'Unit 4B']);
      // The keyboard stays where it was.
      expect(document.activeElement).toBe(field('Property'));
      await userEvent.selectOptions(home()!, 'Unit 4B');
      // Another property has other homes, and a house has none.
      await userEvent.selectOptions(field('Property'), 'oak');
      expect(choices()).toEqual(['Whole building', 'Townhome 1']);
      expect(home()!.value).toBe('');
      await userEvent.selectOptions(field('Property'), 'elm');
      expect(home()).toBeNull();
      await press('Add expense');
      expect(sent()).toMatchObject({ propertyId: 'elm' });
      expect(sent()).not.toHaveProperty('unitId');
      cleanup();

      show([], {}, { properties: [elm, court, oak] });
      await add();
      await userEvent.selectOptions(field('Property'), 'maple');
      await press('Add expense');
      expect(sent()).toMatchObject({ propertyId: 'maple', unitId: '' });
    });

    it('is for the home on the page, unless another is chosen', async () => {
      const page = { propertyId: 'maple', unitId: 'maple-4b', params: { period: '12M' } };
      show([], {}, { properties: [elm, court], ...page });
      await add();
      expect([field('Property').value, home()!.value]).toEqual(['maple', 'maple-4b']);
      await userEvent.type(field('Amount'), '12');
      fireEvent.change(field('Date'), { target: { value: '2026-05-04' } });
      await press('Add expense');
      expect(sent()).toMatchObject({ propertyId: 'maple', unitId: 'maple-4b' });
      await screen.findByText('Expense added');
      // It is in this list.
      expect(screen.queryByRole('link', { name: 'Show' })).toBeNull();
      cleanup();

      show([], {}, { properties: [elm, court], ...page });
      await add();
      await userEvent.selectOptions(home()!, 'Whole building');
      fireEvent.change(field('Date'), { target: { value: '2026-05-04' } });
      await press('Add expense');
      expect(sent()).toMatchObject({ propertyId: 'maple', unitId: '' });
      expect((await screen.findByRole('link', { name: 'Show' })).getAttribute('href')).toBe(
        '/properties/maple/returns?period=CUSTOM&from=2026-05&to=2026-05#expenses',
      );
      cleanup();

      // In this one, but in another month.
      show([], { from: '2026-06-01' }, { properties: [elm, court], ...page });
      await add();
      fireEvent.change(field('Date'), { target: { value: '2026-05-04' } });
      await press('Add expense');
      expect((await screen.findByRole('link', { name: 'Show' })).getAttribute('href')).toBe(
        '/properties/maple/returns?unit=maple-4b&period=CUSTOM&from=2026-05&to=2026-05#expenses',
      );
    });

    it('is asked for where there is one property as well', async () => {
      show([], {}, { properties: [court] });
      await add();
      expect(within(dialog()).queryByLabelText('Property')).toBeNull();
      await userEvent.selectOptions(home()!, 'Unit 2');
      await press('Add expense');
      expect(sent()).toMatchObject({ propertyId: 'maple', unitId: 'maple-2' });
    });

    it('is moved to another one, or to all of them', async () => {
      const own = expense({ unitId: 'maple-4b', unitNumber: '4B' });
      show([own], {}, { properties: [elm, court] });
      await userEvent.click(screen.getByRole('button', { name: /^Edit Repairs/ }));
      expect(home()!.value).toBe('maple-4b');
      await userEvent.selectOptions(home()!, 'Whole building');
      await press('Save');
      expect(sent()).toMatchObject({ propertyId: 'maple', unitId: '' });
      cleanup();

      // Back at its own property it is for its home again.
      show([own], {}, { properties: [elm, court] });
      await userEvent.click(screen.getByRole('button', { name: /^Edit Repairs/ }));
      await userEvent.selectOptions(field('Property'), 'elm');
      await userEvent.selectOptions(field('Property'), 'maple');
      expect(home()!.value).toBe('maple-4b');
    });

    it('stays with one that was archived', async () => {
      const old = expense({ unitId: 'maple-9', unitNumber: '9' });
      for (const property of [court, maple]) {
        show([old], {}, { properties: [elm, property] });
        await userEvent.click(screen.getByRole('button', { name: /^Edit Repairs/ }));
        expect(home()!.value).toBe('maple-9');
        expect(choices().at(-1)).toBe('Unit 9');
        await press('Save');
        expect(sent()).toMatchObject({ propertyId: 'maple', unitId: 'maple-9' });
        cleanup();
      }
      // It is no home of another property.
      show([old], {}, { properties: [elm, court, oak] });
      await userEvent.click(screen.getByRole('button', { name: /^Edit Repairs/ }));
      await userEvent.selectOptions(field('Property'), 'oak');
      expect(choices()).toEqual(['Whole building', 'Townhome 1']);
      await userEvent.selectOptions(field('Property'), 'elm');
      expect(home()).toBeNull();
      cleanup();
      // A new one can't be for it.
      show([old], {}, { properties: [elm, court] });
      await add();
      await userEvent.selectOptions(field('Property'), 'maple');
      expect(choices()).toEqual(['Whole building', 'Unit 2', 'Unit 4B']);
    });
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
      props: Partial<Parameters<typeof Entries>[0]> = {},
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
      entries: [expense({ id: 'first', day: first }), expense({ id: 'last', day: last })],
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
        name: 'Edit Repairs, $1,250.50, Dec 15, 2026, Maple Court',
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
      everyMonths: '',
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

describe('an expense that repeats', () => {
  const add = () => userEvent.click(screen.getByRole('button', { name: 'Add expense' }));
  const box = (name: string) => within(screen.getByRole('dialog', { name }));
  /** What the field says under it. */
  const hint = () => {
    const id = field('Repeats').getAttribute('aria-describedby');
    return id ? document.getElementById(id)!.textContent : null;
  };

  it('says what happens before it is saved', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-26T18:00:00Z'), toFake: ['Date'] });
    show([]);
    await add();
    expect(hint()).toBeNull();
    await userEvent.selectOptions(field('Repeats'), 'Every month');
    expect(hint()).toBe('Next Jan 26, 2027');
    fireEvent.change(field('Date'), { target: { value: '2026-10-31' } });
    expect(hint()).toBe('Adds 1 more up to today');
    fireEvent.change(field('Date'), { target: { value: '2026-10-26' } });
    expect(hint()).toBe('Adds 2 more up to today');
    await userEvent.selectOptions(field('Repeats'), 'Every year');
    expect(hint()).toBe('Next Oct 26, 2027');
    fireEvent.change(field('Date'), { target: { value: '' } });
    expect(hint()).toBeNull();
    fireEvent.change(field('Date'), { target: { value: '2026-10-26' } });
    await press('Add expense');
    expect(sent()).toMatchObject({ occurredOn: '2026-10-26', everyMonths: '12' });
  });

  it('is listed with what is due next, and changed from then on', async () => {
    const yearly = {
      ...dues,
      ...{ id: 'r2', propertyId: 'elm', propertyName: '18 Elm Street', everyMonths: 12 as const },
      ...{ category: 'INSURANCE' as const, amountCents: 145_000, vendor: null },
      ...{ nextOn: '2027-06-15', description: 'Landlord policy' },
    };
    show([], { repeating: [dues, yearly] });
    const lines = within(screen.getByRole('list', { name: 'Repeating costs' }));
    expect(lines.getAllByRole('listitem').map(({ textContent }) => textContent)).toEqual([
      'Maple CourtHOA fees · Maple HOA · Next Jan 1, 2027$120.00 a monthEdit',
      '18 Elm StreetInsurance · Landlord policy · Next Jun 15, 2027$1,450.00 a yearEdit',
    ]);
    await userEvent.click(lines.getByRole('button', { name: /^Edit Maple Court, HOA fees/ }));
    const form = box('Edit repeating cost');
    const value = (name: string | RegExp) => form.getByLabelText<HTMLInputElement>(name).value;
    expect(
      ['Property', 'Category', 'Amount', 'Repeats', 'Next', /^Last/, /^Vendor/].map(value),
    ).toEqual(['maple', 'HOA', '120.00', '1', '2027-01-01', '', 'Maple HOA']);
    mocks.change.mockResolvedValueOnce({
      problems: { nextOn: 'Choose a day that is still to come.' },
    });
    await userEvent.click(form.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(document.activeElement).toBe(form.getByLabelText('Next')));
    fireEvent.change(form.getByLabelText('Next'), { target: { value: '2027-02-01' } });
    await pressButton('Save', screen.getByRole('dialog', { name: 'Edit repeating cost' }));
    expect(await screen.findByText('Repeating cost saved')).toBeTruthy();
    expect(mocks.change.mock.lastCall![0]).toBe('r1');
    expect(Object.fromEntries(mocks.change.mock.lastCall![1] as FormData)).toEqual({
      propertyId: 'maple',
      category: 'HOA',
      amount: '120.00',
      everyMonths: '1',
      nextOn: '2027-02-01',
      endsOn: '',
      vendor: 'Maple HOA',
      description: '',
    });
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it('says which home it is for, and is moved to another', async () => {
    const homes = [
      { id: 'maple-2', name: 'Unit 2' },
      { id: 'maple-4b', name: 'Unit 4B' },
    ];
    const own = { ...dues, unitId: 'maple-4b', unitNumber: '4B' };
    const said = () => screen.getByRole('list', { name: 'Repeating costs' }).textContent;
    show([], { repeating: [own] }, { properties: [elm, { ...maple, homes }] });
    expect(said()).toBe('Maple Court 4BHOA fees · Maple HOA · Next Jan 1, 2027$120.00 a monthEdit');
    await userEvent.click(screen.getByRole('button', { name: /^Edit Maple Court 4B, HOA fees/ }));
    const form = box('Edit repeating cost');
    expect(form.getByLabelText<HTMLSelectElement>('Home').value).toBe('maple-4b');
    await userEvent.selectOptions(form.getByLabelText('Home'), 'Unit 2');
    await pressButton('Save', screen.getByRole('dialog', { name: 'Edit repeating cost' }));
    expect(Object.fromEntries(mocks.change.mock.lastCall![1] as FormData)).toMatchObject({
      ...{ propertyId: 'maple', unitId: 'maple-2' },
    });
    cleanup();
    show([], { repeating: [own] }, { propertyId: 'maple' });
    expect(said()).toBe('HOA feesUnit 4B · Maple HOA · Next Jan 1, 2027$120.00 a monthEdit');
    cleanup();
    show([], { repeating: [own] }, { propertyId: 'maple', unitId: 'maple-4b' });
    expect(said()).toBe('HOA feesMaple HOA · Next Jan 1, 2027$120.00 a monthEdit');
  });

  it('is named by its kind where there is one property', () => {
    show([], { repeating: [dues] }, { propertyId: 'maple' });
    expect(screen.getByRole('list', { name: 'Repeating costs' }).textContent).toBe(
      'HOA feesMaple HOA · Next Jan 1, 2027$120.00 a monthEdit',
    );
    cleanup();
    show([]);
    expect(screen.queryByText('Repeating costs')).toBeNull();
  });

  it('leads from one time to all of them', async () => {
    show([expense({ category: 'HOA', repeatingCostId: 'r1' })], { repeating: [dues] });
    await userEvent.click(screen.getByRole('button', { name: /^Edit HOA fees/ }));
    // It repeats already.
    expect(within(dialog()).queryByRole('combobox', { name: 'Repeats' })).toBeNull();
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Change repeating cost' }));
    expect(screen.queryByRole('dialog', { name: 'Edit expense' })).toBeNull();
    expect(box('Edit repeating cost').getByLabelText<HTMLInputElement>('Next').value).toBe(
      '2027-01-01',
    );
    cleanup();
    // One that has stopped can begin again.
    show([expense({ category: 'HOA', repeatingCostId: 'r1' })]);
    await userEvent.click(screen.getByRole('button', { name: /^Edit HOA fees/ }));
    expect(field('Repeats').value).toBe('');
  });

  it('stops only after a yes', async () => {
    show([], { repeating: [dues] }, { propertyId: 'maple' });
    await userEvent.click(screen.getByRole('button', { name: /^Edit HOA fees/ }));
    const form = box('Edit repeating cost');
    await userEvent.click(form.getByRole('button', { name: 'Stop repeating' }));
    const sure = box('Stop repeating this cost?');
    expect(sure.getByText('What was entered so far stays.')).toBeTruthy();
    expect(mocks.stop).not.toHaveBeenCalled();
    mocks.stop.mockRejectedValueOnce(new Error('offline'));
    await userEvent.click(sure.getByRole('button', { name: 'Stop repeating' }));
    expect(await screen.findByText('It could not be stopped. Try again.')).toBeTruthy();
    await userEvent.click(form.getByRole('button', { name: 'Stop repeating' }));
    await userEvent.click(
      box('Stop repeating this cost?').getByRole('button', { name: 'Stop repeating' }),
    );
    expect(await screen.findByText('No longer repeats')).toBeTruthy();
    expect(mocks.stop).toHaveBeenLastCalledWith('r1');
    expect(mocks.remove).not.toHaveBeenCalled();
  });
});

describe('the receipts of an expense', () => {
  const bill = { id: 'd1', name: 'bill.pdf' };
  const file = (name: string, type = 'application/pdf') => new File(['%PDF-1.4'], name, { type });
  const receipts = () =>
    within(dialog())
      .queryAllByRole('button', { name: /^Remove .+\./ })
      .map((button) => button.getAttribute('aria-label')!.replace('Remove ', ''));
  const choose = (...files: File[]) =>
    userEvent.upload(within(dialog()).getByLabelText<HTMLInputElement>('Add receipt'), files, {
      applyAccept: false,
    });
  const edit = async (over: Partial<ExpenseView> = {}) => {
    show([expense({ receipts: [bill], ...over })]);
    await userEvent.click(screen.getByRole('button', { name: /^Edit Repairs/ }));
  };
  /** What was asked of the files, and how it is answered. */
  const asked: string[] = [];
  const answer = vi.fn<(asked: string) => Response>();
  beforeEach(() => {
    asked.length = 0;
    answer.mockReset();
    answer.mockImplementation(() => Response.json({ file: { id: 'new', name: 'new.pdf' } }));
    vi.stubGlobal('fetch', async (address: string, init: RequestInit) => {
      const body = init.body as FormData | undefined;
      const sent = body && [body.get('targetType'), body.get('targetId'), body.get('file')];
      const name = [init.method, address, ...(sent ?? [])]
        .map((part) => (part instanceof File ? part.name : part))
        .join(' ');
      asked.push(name);
      return answer(name);
    });
  });

  it('are opened from the list and from the form', async () => {
    await edit();
    expect(screen.getByRole('link', { name: 'Receipt bill.pdf' }).getAttribute('href')).toBe(
      '/api/files/d1/preview',
    );
    const link = within(dialog()).getByRole('link', { name: 'bill.pdf' });
    expect([link.getAttribute('href'), link.getAttribute('target')]).toEqual([
      '/api/files/d1/preview',
      '_blank',
    ]);
  });

  it('are kept once the expense is', async () => {
    show([]);
    await userEvent.click(screen.getByRole('button', { name: 'Add expense' }));
    await choose(file('roof.pdf'), file('wrong.pdf'));
    await choose(file('photo.jpg', 'image/jpeg'));
    expect(receipts()).toEqual(['roof.pdf', 'wrong.pdf', 'photo.jpg']);
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Remove wrong.pdf' }));
    expect(document.activeElement).toBe(within(dialog()).getByLabelText('Add receipt'));
    expect(asked).toEqual([]);
    await press('Add expense');
    expect(await screen.findByText('Expense added')).toBeTruthy();
    expect(asked).toEqual([
      'POST /api/files expense e9 roof.pdf',
      'POST /api/files expense e9 photo.jpg',
    ]);
    // They are no part of the form itself.
    expect([...(mocks.save.mock.lastCall![1] as FormData).keys()]).not.toContain('file');
  });

  it('are taken away once the expense is saved, and not before', async () => {
    await edit();
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Remove bill.pdf' }));
    expect(receipts()).toEqual([]);
    expect(asked).toEqual([]);
    // It was gone already.
    answer.mockReturnValue(new Response(null, { status: 404 }));
    await press('Save');
    expect(await screen.findByText('Expense saved')).toBeTruthy();
    expect(asked).toEqual(['DELETE /api/files/d1']);
  });

  it('are tried again alone when only they went wrong', async () => {
    show([]);
    await userEvent.click(screen.getByRole('button', { name: 'Add expense' }));
    await choose(file('roof.pdf'), file('new.pdf'));
    answer.mockImplementation((asked) =>
      asked.endsWith('roof.pdf')
        ? new Response(null, { status: 500 })
        : Response.json({ file: { id: 'd2', name: 'new.pdf' } }),
    );
    await press('Add expense');
    expect(
      await screen.findByText('The cost is saved, but not its receipts. Try again.'),
    ).toBeTruthy();
    // The one behind the form is there already.
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(receipts().sort()).toEqual(['new.pdf', 'roof.pdf']);
    answer.mockImplementation(() => Response.json({ file: { id: 'd3', name: 'roof.pdf' } }));
    asked.length = 0;
    await press('Add expense');
    expect(await screen.findByText('Expense added')).toBeTruthy();
    expect(asked).toEqual(['POST /api/files expense e9 roof.pdf']);
    expect(mocks.save.mock.calls.map(([id]) => id)).toEqual([null, 'e9']);
  });

  it('are PDFs or photos of up to 25 MB', async () => {
    await edit({ receipts: [] });
    await choose(file('notes.docx', 'application/msword'), file('roof.pdf'));
    expect(within(dialog()).getByRole('alert').textContent).toBe(
      'Choose a PDF, or a photo as JPG or PNG.',
    );
    expect(receipts()).toEqual(['roof.pdf']);
    const large = file('large.pdf');
    Object.defineProperty(large, 'size', { value: 26 * 1024 * 1024 });
    await choose(large);
    expect(within(dialog()).getByRole('alert').textContent).toBe('A file can have up to 25 MB.');
    await choose(file('more.pdf'));
    expect(within(dialog()).queryByRole('alert')).toBeNull();
    expect(receipts()).toEqual(['roof.pdf', 'more.pdf']);
  });
});
