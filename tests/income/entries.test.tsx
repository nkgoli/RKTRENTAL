// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  remove: vi.fn(),
  change: vi.fn(),
  stop: vi.fn(),
  cost: vi.fn(),
  costs: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/returns',
  useRouter: () => ({ refresh: mocks.refresh, replace: vi.fn() }),
}));
vi.mock('@/app/(manager)/returns/actions', () => ({
  saveIncomeAction: mocks.save,
  removeIncomeAction: mocks.remove,
  saveRepeatingIncomeAction: mocks.change,
  stopRepeatingIncomeAction: mocks.stop,
  // What is for costs isn't asked for here.
  saveExpenseAction: mocks.cost,
  removeExpenseAction: mocks.cost,
  saveRepeatingAction: mocks.costs,
  stopRepeatingAction: mocks.costs,
}));

import { Entries } from '@/components/returns/Entries';
import type { EntryList } from '@/components/returns/entry-list';
import { ToastProvider } from '@/components/ui';
import type { IncomeView, RepeatingIncomeView } from '@/lib/income/view';
import { localToday } from '@/lib/local-day';
import { pressButton } from '../press';

const elm = { id: 'elm', name: '18 Elm Street' };
const homes = [
  { id: 'maple-2', name: 'Unit 2' },
  { id: 'maple-4b', name: 'Unit 4B' },
];
const maple = { id: 'maple', name: 'Maple Court', homes };
const income = (over: Partial<IncomeView> = {}): IncomeView => ({
  ...{ id: 'i1', propertyId: 'maple', propertyName: 'Maple Court', unitId: null, unitNumber: null },
  ...{ category: 'LAUNDRY', amountCents: 24_050, day: '2026-12-08', date: 'Dec 8, 2026' },
  ...{ upcoming: false, payer: 'Coin-Op Laundry', description: 'Machine 2' },
  repeatingIncomeId: null,
  ...over,
});
const space: RepeatingIncomeView = {
  ...{ id: 'r1', propertyId: 'maple', propertyName: 'Maple Court', unitId: null, unitNumber: null },
  ...{ category: 'PARKING', amountCents: 12_000, payer: 'Sunrise Bakery', description: 'Space 9' },
  ...{ everyMonths: 1, startsOn: '2026-10-05', nextOn: '2027-01-05', endsOn: null },
};
type IncomeList = Extract<EntryList, { kind: 'income' }>;
const listed = (entries: IncomeView[], over: Partial<IncomeList> = {}): IncomeList => ({
  ...{ kind: 'income', entries, repeating: [], total: entries.length },
  ...{ page: 1, size: 10, long: false, category: null, search: '', asked: { list: 'income' } },
  ...{ from: '2026-01-01', before: null },
  ...over,
});
const earned = [
  { category: 'LAUNDRY', label: 'Laundry', amountCents: 300_000 },
  { category: 'PARKING', label: 'Parking', amountCents: 100_000 },
];
const show = (
  entries: IncomeView[],
  over: Partial<IncomeList> = {},
  props: Partial<Parameters<typeof Entries>[0]> = {},
) =>
  render(
    <ToastProvider>
      <Entries
        list={listed(entries, over)}
        byCategory={{ cost: [], income: earned }}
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
  mocks.change.mockResolvedValue({ saved: true });
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
  };
  window.history.replaceState(null, '', '/returns?period=12M&list=income');
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  expect(mocks.cost).not.toHaveBeenCalled();
  expect(mocks.costs).not.toHaveBeenCalled();
});

const table = () => screen.getByRole('table', { name: 'Other income' });
const rows = () =>
  within(table())
    .getAllByRole('row')
    .map((row) => [...row.children].map((cell) => cell.textContent).join(' | '));
const dialog = () => screen.getByRole('dialog', { name: /income$/ });
const field = (name: RegExp | string) => within(dialog()).getByLabelText<HTMLInputElement>(name);
const press = (name: string) => pressButton(name, dialog());
const sent = (saved = mocks.save) => Object.fromEntries(saved.mock.lastCall![1] as FormData);
const add = () => userEvent.click(screen.getByRole('button', { name: 'Add income' }));

describe('what came in besides the rent', () => {
  it('is listed one by one below the totals', () => {
    show([
      income({ id: 'i2', day: '2027-02-01', date: 'Feb 1, 2027', upcoming: true }),
      income({ unitId: 'maple-4b', unitNumber: '4B', category: 'STORAGE', payer: null }),
    ]);
    expect(screen.getByText('$4,000 total')).toBeTruthy();
    expect(rows()).toEqual([
      'Date | Category | Details | Property | Amount | ',
      'Feb 1, 2027Upcoming | Laundry | Coin-Op Laundry\u00a0· Machine 2 | Maple Court | $240.50 | Edit',
      'Dec 8, 2026 | Storage | Machine 2 | Maple Court 4B | $240.50 | Edit',
    ]);
    expect(
      screen.getByRole('button', { name: 'Edit Storage, $240.50, Dec 8, 2026, Maple Court 4B' }),
    );
    const totals = within(screen.getByRole('list', { name: 'Other income by category' }));
    expect(totals.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
      '/returns?period=12M&list=income&category=LAUNDRY',
      '/returns?period=12M&list=income&category=PARKING',
    ]);
  });

  it('is one of two lists, each with its own address', () => {
    const choices = () => {
      const both = within(screen.getByRole('group', { name: 'Show' })).getAllByRole('link');
      return both.map((link) => [
        link.textContent,
        link.getAttribute('href'),
        link.getAttribute('aria-current'),
      ]);
    };
    // What was looked for in one of them says nothing about the other.
    const asked = { list: 'income', category: 'LAUNDRY', q: 'coin' };
    show([income()], { ...{ asked, category: 'LAUNDRY', search: 'coin', page: 2 } });
    expect(choices()).toEqual([
      ['Expenses', '/returns?period=12M', null],
      ['Other income', '/returns?period=12M&list=income', 'true'],
    ]);
    // Its heading is there for whoever goes from one to the next.
    expect(screen.getByRole('heading', { name: 'Other income' })).toBeTruthy();
  });

  it('says so when there is none, or nothing like it', () => {
    show([], {}, { byCategory: { cost: earned, income: [] } });
    expect(screen.getByText('No other income this period.')).toBeTruthy();
    // The other list is not empty.
    expect(screen.getByText('$0 total')).toBeTruthy();
    expect(screen.queryByRole('list')).toBeNull();
    cleanup();
    show([], { category: 'VENDING', asked: { list: 'income', category: 'VENDING' } });
    expect(screen.getByText('No matches.')).toBeTruthy();
    const chosen = screen.getByRole('link', { name: 'Vending machines, show all' });
    expect(chosen.getAttribute('href')).toBe('/returns?period=12M&list=income');
  });

  it('comes ten at a time', () => {
    show([income()], { total: 34, page: 2, long: true });
    expect(screen.getByRole('searchbox', { name: 'Search other income' })).toBeTruthy();
    expect(screen.getByText('11–20 of 34 entries')).toBeTruthy();
    const pages = within(screen.getByRole('navigation')).getAllByRole('link');
    expect(pages.map((link) => link.getAttribute('href'))).toEqual([
      '/returns?period=12M&list=income',
      '/returns?period=12M&list=income&page=3',
    ]);
  });
});

describe('new income', () => {
  it('is asked for in full, with nothing chosen for the manager but today', async () => {
    show([]);
    await add();
    const choices = [...field('Category').querySelectorAll('option')].map((one) => one.textContent);
    expect(choices).toEqual([
      ...[
        'Choose a category',
        'Fees',
        'Laundry',
        'Parking',
        'Storage',
        'Vending machines',
        'Other',
      ],
    ]);
    expect(field('Date').value).toBe(localToday());
    // There is no bill to keep.
    expect(within(dialog()).queryByLabelText('Add receipt')).toBeNull();
    expect(within(dialog()).queryByLabelText(/^Vendor/)).toBeNull();
    await userEvent.selectOptions(field('Property'), 'maple');
    await userEvent.selectOptions(field('Home'), 'Unit 4B');
    await userEvent.selectOptions(field('Category'), 'STORAGE');
    await userEvent.type(field('Amount'), '80');
    await userEvent.type(field(/^Paid by/), 'Nora Lane');
    await userEvent.type(field(/^Description/), 'Cage 3');
    await press('Add income');
    expect(await screen.findByText('Income added')).toBeTruthy();
    expect(mocks.save).toHaveBeenCalledExactlyOnceWith(null, expect.any(FormData));
    expect(sent()).toEqual({
      ...{ propertyId: 'maple', unitId: 'maple-4b', category: 'STORAGE', amount: '80' },
      ...{ receivedOn: localToday(), everyMonths: '', payer: 'Nora Lane', description: 'Cage 3' },
    });
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(screen.queryByRole('link', { name: 'Show' })).toBeNull();
  });

  it('is shown where it is, when that isn’t here', async () => {
    show([], {}, { propertyId: 'maple' });
    await add();
    await userEvent.selectOptions(field('Property'), 'elm');
    fireEvent.change(field('Date'), { target: { value: '2026-05-04' } });
    await press('Add income');
    expect((await screen.findByRole('link', { name: 'Show' })).getAttribute('href')).toBe(
      '/properties/elm/returns?list=income&period=CUSTOM&from=2026-05&to=2026-05#income',
    );
  });

  it('says what is wrong next to the field', async () => {
    const day = 'Enter the date it came in.';
    mocks.save.mockResolvedValue({
      problems: { receivedOn: day, payer: 'Use up to 80 characters.' },
    });
    show([]);
    await add();
    await press('Add income');
    await waitFor(() => expect(document.activeElement).toBe(field('Date')));
    expect(within(dialog()).getByText(day)).toBeTruthy();
    expect(within(dialog()).getByText('Use up to 80 characters.')).toBeTruthy();
    mocks.save.mockRejectedValue(new Error('offline'));
    await press('Add income');
    expect(await screen.findByText('The income could not be saved. Try again.')).toBeTruthy();
  });

  it('says what happens where it repeats', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-26T18:00:00Z'), toFake: ['Date'] });
    show([]);
    await add();
    await userEvent.selectOptions(field('Repeats'), 'Every month');
    expect(within(dialog()).getByText('Next Jan 26, 2027')).toBeTruthy();
    fireEvent.change(field('Date'), { target: { value: '2026-10-05' } });
    expect(within(dialog()).getByText('Adds 2 more up to today')).toBeTruthy();
    await press('Add income');
    expect(sent()).toMatchObject({ receivedOn: '2026-10-05', everyMonths: '1' });
  });
});

describe('income that was entered', () => {
  const edit = () =>
    userEvent.click(
      screen.getByRole('button', { name: 'Edit Laundry, $240.50, Dec 8, 2026, Maple Court' }),
    );

  it('can be put right in every part', async () => {
    show([income()]);
    await edit();
    const parts = ['Property', 'Home', 'Category', 'Amount', 'Date', /^Paid by/, /^Description/];
    expect(parts.map((name) => field(name).value)).toEqual([
      ...['maple', '', 'LAUNDRY', '240.50', '2026-12-08', 'Coin-Op Laundry', 'Machine 2'],
    ]);
    await userEvent.selectOptions(field('Home'), 'Unit 2');
    await userEvent.selectOptions(field('Category'), 'VENDING');
    await userEvent.clear(field(/^Paid by/));
    await press('Save');
    expect(await screen.findByText('Income saved')).toBeTruthy();
    expect(mocks.save).toHaveBeenCalledExactlyOnceWith('i1', expect.any(FormData));
    expect(sent()).toMatchObject({ unitId: 'maple-2', category: 'VENDING', payer: '' });
  });

  it('is removed only after a yes', async () => {
    show([income()]);
    await edit();
    await press('Remove');
    const sure = within(screen.getByRole('dialog', { name: 'Remove this income?' }));
    expect(sure.getByText('$240.50 · Dec 8, 2026')).toBeTruthy();
    expect(mocks.remove).not.toHaveBeenCalled();
    await userEvent.click(sure.getByRole('button', { name: 'Remove' }));
    expect(await screen.findByText('Income removed')).toBeTruthy();
    expect(mocks.remove).toHaveBeenCalledExactlyOnceWith('i1');
  });
});

describe('income that comes back', () => {
  const box = (name: string) => within(screen.getByRole('dialog', { name }));

  it('is listed with what is due next, and changed from then on', async () => {
    const cage = {
      ...space,
      ...{ id: 'r2', unitId: 'maple-4b', unitNumber: '4B', category: 'STORAGE' as const },
      ...{ amountCents: 24_000, everyMonths: 3 as const, payer: null, description: 'Cage 3' },
    };
    show([], { repeating: [space, cage] });
    const lines = within(screen.getByRole('list', { name: 'Repeating income' }));
    expect(lines.getAllByRole('listitem').map(({ textContent }) => textContent)).toEqual([
      'Maple CourtParking · Sunrise Bakery · Next Jan 5, 2027$120.00 a monthEdit',
      'Maple Court 4BStorage · Cage 3 · Next Jan 5, 2027$240.00 every 3 monthsEdit',
    ]);
    await userEvent.click(lines.getByRole('button', { name: /^Edit Maple Court, Parking/ }));
    const form = box('Edit repeating income');
    expect(form.getByLabelText<HTMLInputElement>(/^Paid by/).value).toBe('Sunrise Bakery');
    fireEvent.change(form.getByLabelText('Amount'), { target: { value: '130' } });
    fireEvent.change(form.getByLabelText(/^Last/), { target: { value: '2027-06-05' } });
    await pressButton('Save', screen.getByRole('dialog', { name: 'Edit repeating income' }));
    expect(await screen.findByText('Repeating income saved')).toBeTruthy();
    expect(mocks.change.mock.lastCall![0]).toBe('r1');
    expect(sent(mocks.change)).toEqual({
      ...{ propertyId: 'maple', unitId: '', category: 'PARKING', amount: '130', everyMonths: '1' },
      ...{ nextOn: '2027-01-05', endsOn: '2027-06-05' },
      ...{ payer: 'Sunrise Bakery', description: 'Space 9' },
    });
  });

  it('is reached from one time of it', async () => {
    show([income({ repeatingIncomeId: 'r1' })], { repeating: [space] });
    await userEvent.click(screen.getByRole('button', { name: /^Edit Laundry/ }));
    expect(within(dialog()).queryByRole('combobox', { name: 'Repeats' })).toBeNull();
    const change = { name: 'Change repeating income' };
    await userEvent.click(within(dialog()).getByRole('button', change));
    expect(box('Edit repeating income').getByLabelText<HTMLInputElement>('Next').value).toBe(
      '2027-01-05',
    );
  });

  it('stops only after a yes', async () => {
    show([], { repeating: [space] });
    await userEvent.click(screen.getByRole('button', { name: /^Edit Maple Court, Parking/ }));
    const form = box('Edit repeating income');
    await userEvent.click(form.getByRole('button', { name: 'Stop repeating' }));
    const sure = box('Stop repeating this income?');
    expect(sure.getByText('What was entered so far stays.')).toBeTruthy();
    expect(mocks.stop).not.toHaveBeenCalled();
    await userEvent.click(sure.getByRole('button', { name: 'Stop repeating' }));
    expect(await screen.findByText('No longer repeats')).toBeTruthy();
    expect(mocks.stop).toHaveBeenCalledExactlyOnceWith('r1');
    expect(mocks.remove).not.toHaveBeenCalled();
  });
});
