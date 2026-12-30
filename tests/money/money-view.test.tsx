// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  load: vi.fn(),
  costs: vi.fn(),
  income: vi.fn(),
  saveCost: vi.fn(),
  removeCost: vi.fn(),
  saveIncome: vi.fn(),
  removeIncome: vi.fn(),
  saveLoan: vi.fn(),
  removeLoan: vi.fn(),
  saveRepeating: vi.fn(),
  stopRepeating: vi.fn(),
  saveReturning: vi.fn(),
  stopReturning: vi.fn(),
  saveValue: vi.fn(),
  removeValue: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  usePathname: () => window.location.pathname,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock('@/app/(manager)/money/actions', () => ({
  loadMoneyAction: mocks.load,
  loadCostsAction: mocks.costs,
  loadIncomeAction: mocks.income,
}));
vi.mock('@/app/(manager)/returns/actions', () => ({
  saveExpenseAction: mocks.saveCost,
  removeExpenseAction: mocks.removeCost,
  saveMortgageAction: mocks.saveLoan,
  removeMortgageAction: mocks.removeLoan,
  saveRepeatingAction: mocks.saveRepeating,
  stopRepeatingAction: mocks.stopRepeating,
  saveIncomeAction: mocks.saveIncome,
  removeIncomeAction: mocks.removeIncome,
  saveRepeatingIncomeAction: mocks.saveReturning,
  stopRepeatingIncomeAction: mocks.stopReturning,
  saveValueAction: mocks.saveValue,
  removeValueAction: mocks.removeValue,
}));

import { MoneyView } from '@/components/money/MoneyView';
import { follow } from '@/components/shell/go';
import { MemberContext } from '@/components/shell/member';
import { ToastProvider } from '@/components/ui';
import type { ExpenseView, RepeatingView } from '@/lib/expenses/view';
import type { IncomeView, RepeatingIncomeView } from '@/lib/income/view';
import type { Books, Money } from '@/lib/money/books';
import { pressButton } from '../press';
import { cedar, money } from './sample';

const lock: ExpenseView = {
  id: 'cost-lock',
  propertyId: 'elm',
  propertyName: '18 Elm Street',
  unitId: null,
  unitNumber: null,
  category: 'REPAIRS',
  amountCents: 75_000,
  day: '2026-12-04',
  date: 'Dec 4, 2026',
  vendor: 'Keyline Services',
  description: 'New front lock',
  upcoming: false,
  repeatingCostId: null,
  receipts: [],
};

/** Paid every month for the house, and once a year for the building. */
const pest: RepeatingView = {
  id: 'every-month',
  propertyId: 'elm',
  propertyName: '18 Elm Street',
  unitId: null,
  unitNumber: null,
  category: 'REPAIRS',
  amountCents: 4_500,
  vendor: null,
  description: 'Pest control',
  everyMonths: 1,
  startsOn: '2026-10-05',
  nextOn: '2027-01-05',
  endsOn: null,
};
const policy: RepeatingView = {
  ...pest,
  id: 'every-year',
  propertyId: 'maple',
  propertyName: 'Maple Court',
  category: 'INSURANCE',
  amountCents: 240_000,
  vendor: 'Plain Insurance',
  description: null,
  everyMonths: 12,
  nextOn: '2027-11-02',
};

/** A parking space of the building that somebody else pays for, and one time they did. */
const space: RepeatingIncomeView = {
  id: 'space-9',
  propertyId: 'maple',
  propertyName: 'Maple Court',
  unitId: null,
  unitNumber: null,
  category: 'PARKING',
  amountCents: 12_000,
  payer: 'Sunrise Bakery',
  description: 'Space 9',
  everyMonths: 1,
  startsOn: '2026-12-05',
  nextOn: '2027-01-05',
  endsOn: null,
};
const parked: IncomeView = {
  id: 'income-space',
  propertyId: 'maple',
  propertyName: 'Maple Court',
  unitId: null,
  unitNumber: null,
  category: 'PARKING',
  amountCents: 12_000,
  payer: 'Sunrise Bakery',
  description: 'Space 9',
  repeatingIncomeId: 'space-9',
  day: '2026-12-05',
  date: 'Dec 5, 2026',
  upcoming: false,
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ now: new Date('2026-12-24T18:00:00Z'), toFake: ['Date'] });
  window.matchMedia = vi.fn((query: string) => ({
    matches: query === '(pointer: fine)',
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })) as unknown as typeof window.matchMedia;
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
  };
  mocks.load.mockResolvedValue(money());
  mocks.costs.mockResolvedValue({ entries: [lock], more: false });
  mocks.income.mockResolvedValue({ entries: [parked], more: false });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function show(address = '/money', books: Money = money()) {
  window.history.replaceState(null, '', address);
  return render(
    <ToastProvider>
      <MoneyView money={books} />
    </ToastProvider>,
  );
}
const address = () => window.location.pathname + window.location.search;
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const box = (name: string) => screen.getByRole('complementary', { name });
const beside = (name: string) => within(box(name));
const add = (kind: 'income' | 'cost' | 'loan' | 'value', panel = '18 Elm Street') =>
  userEvent.click(beside(panel).getByRole('button', { name: `Add ${kind}` }));
const words = (elements: HTMLElement[]) => elements.map(({ textContent }) => textContent);
const rows = () =>
  screen
    .getAllByRole('row')
    .map((row) =>
      [...(row as HTMLTableRowElement).cells].map(({ textContent }) => textContent).join(' | '),
    );
/** What a part of the panel says, line by line. */
const part = (name: string, panel: string) =>
  [...beside(panel).getByRole('heading', { name }).closest('section')!.querySelectorAll('div, li')]
    .filter((line) => !line.querySelector('div, li'))
    .map(({ textContent }) => textContent);
const sent = (action: typeof mocks.load) => [
  action.mock.lastCall![0],
  Object.fromEntries(action.mock.lastCall![1] as FormData),
];

describe('money', () => {
  it('shows what is left of the rent, of each property and of all homes', () => {
    show();
    expect(words(screen.getAllByRole('heading', { level: 1 }))).toEqual(['December 2026Dec 2026']);
    expect(
      words(within(screen.getByRole('list', { name: 'All homes' })).getAllByRole('listitem')),
    ).toEqual(['Rent$23,800', 'Costs−$3,450', 'Loans−$1,000', 'Left$19,350']);
    expect(rows()).toEqual([
      'Property | Rent | Costs | Loan | Left | Return',
      '18 Elm Street | $1,800 | $1,050 | $1,000 | −$250 | 0.6%',
      'Maple Court | $22,000 | $2,400 | $0 | $19,600 | —',
      'All homes | $23,800 | $3,450 | $1,000 | $19,350 | 0.6%',
    ]);
    const all = beside('All homes');
    expect(all.getByRole('banner').textContent).toBe('All homes13 homes$19,350 left');
    expect(part('Other income', 'All homes')).toEqual(['Other incomeAdd']);
    expect(part('Costs', 'All homes')).toEqual([
      'CostsAdd',
      'Repairs$1,650',
      'Insurance$1,500',
      'Property taxes$300',
    ]);
    expect(part('Value', 'All homes')).toEqual(['ValueAdd', '1 of 2 properties$400,000']);
    expect(part('Return', 'All homes')).toEqual([
      'ReturnLast 12 months',
      'Cap rate0.6%',
      'Cash-on-cash0.6%',
    ]);
  });

  it('goes to other months and years, as far as there are records', async () => {
    show();
    await userEvent.click(button('Later month'));
    expect(address()).toBe('/money?when=2027-01');
    expect(button('Later month')).toHaveProperty('disabled', true);
    await userEvent.click(button('Earlier month'));
    // This month needs no address of its own.
    expect(address()).toBe('/money');
    await userEvent.click(button('Year'));
    expect(address()).toBe('/money?when=2026');
    expect(rows()[3]).toBe('All homes | $45,600 | $3,850 | $2,000 | $39,750 | 0.6%');
    await userEvent.click(button('Earlier year'));
    expect(address()).toBe('/money?when=2025');
    expect(button('Earlier year')).toHaveProperty('disabled', true);
    await userEvent.click(button('Month'));
    expect(address()).toBe('/money?when=2025-12');
    // What isn't known is this month.
    cleanup();
    show('/money?when=2019-01');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('December 2026');
  });

  it('opens a property beside the table, and Back closes it', async () => {
    show();
    const elm = screen.getByRole('link', { name: '18 Elm Street' });
    expect(elm.getAttribute('href')).toBe('/money?property=elm');
    await userEvent.click(elm);
    expect(address()).toBe('/money?property=elm');
    expect(elm.getAttribute('aria-current')).toBe('true');
    expect(beside('18 Elm Street').getByRole('banner').textContent).toBe(
      '18 Elm Street1 home−$250 left',
    );
    expect(part('Loans', '18 Elm Street')).toEqual([
      'LoansAdd',
      'Lone Oak Bank$1,000 a monthSince Nov 2025',
    ]);
    expect(
      beside('18 Elm Street')
        .getByRole('link', { name: /^Purchase price/ })
        .getAttribute('href'),
    ).toBe('/properties/elm/edit');
    act(() => {
      window.history.replaceState(null, '', '/money');
      fireEvent.popState(window);
    });
    expect(beside('All homes')).toBeTruthy();
    expect(document.activeElement).toBe(elm);
  });

  it('estimates the return where there are records of less than a year', () => {
    const two = money({ books: [cedar, money().books[0]] });
    show('/money?property=cedar', two);
    expect(part('Return', 'Cedar House')).toEqual([
      'Return12 months, estimated',
      'Cap rate≈7.9%',
      'Cash-on-cash≈14.2%',
    ]);
    // Each on its price: 7.9% on $300,000 and 0.6% on $400,000.
    expect(rows().map((row) => row.split(' | ').at(-1))).toEqual([
      'Return',
      '≈7.9%',
      '0.6%',
      '≈3.7%',
    ]);
    cleanup();
    show('/money', two);
    expect(part('Return', 'All homes')[0]).toBe('ReturnPartly estimated');
    cleanup();
    // What is over is what it was, for as many months as there were.
    show('/money?property=cedar&when=2026-11', two);
    expect(part('Return', 'Cedar House').slice(0, 2)).toEqual(['ReturnNov 2026', 'Cap rate8.0%']);
    cleanup();
    show('/money?property=elm&when=2025');
    expect(part('Return', '18 Elm Street')[0]).toBe('Return2 months to Dec 2025');
    cleanup();
    // Before its first rent there is none.
    show('/money?property=cedar&when=2026-10', two);
    expect(beside('Cedar House').queryByRole('heading', { name: 'Return' })).toBeNull();
  });

  it('asks for the price where there is none, and gives no return', async () => {
    show('/money?property=maple');
    const maple = beside('Maple Court');
    expect(part('Value', 'Maple Court')).toEqual(['ValueAdd', 'Purchase priceAdd']);
    expect(maple.getByRole('link', { name: /^Purchase price/ }).getAttribute('href')).toBe(
      '/properties/maple/edit',
    );
    expect(maple.queryByRole('heading', { name: 'Return' })).toBeNull();
    await userEvent.click(button('Close'));
    expect(address()).toBe('/money');
  });

  it('is only about the property where there is one', () => {
    show('/money', money({ books: [money().books[0]] }));
    expect(beside('18 Elm Street')).toBeTruthy();
    expect(screen.queryByRole('rowheader', { name: 'All homes' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Returns' }).getAttribute('href')).toBe(
      '/returns?property=elm',
    );
  });

  it('leads to the taxes and the returns of what is open', async () => {
    show('/money?when=2026');
    const links = () =>
      ['Taxes', 'Returns', 'ROI analysis', 'Owner payouts', 'Export'].map((name) =>
        screen.getByRole('link', { name }).getAttribute('href'),
      );
    expect(links()).toEqual([
      '/taxes?year=2026',
      '/returns',
      '/roi-analysis',
      '/payments#owner-payouts-heading',
      '/returns/export?period=CUSTOM&from=2026-01&to=2026-12',
    ]);
    await userEvent.click(screen.getByRole('link', { name: '18 Elm Street' }));
    await userEvent.click(button('Month'));
    expect(links()).toEqual([
      '/taxes?property=elm',
      '/returns?property=elm',
      '/roi-analysis?property=elm',
      '/payments#owner-payouts-heading',
      '/returns/export?property=elm&period=CUSTOM&from=2026-12&to=2026-12',
    ]);
  });

  it('shows each month, and goes to the one that is chosen', async () => {
    show('/money?property=elm');
    const elm = beside('18 Elm Street');
    const months = elm
      .getByRole('heading', { name: 'Left each month' })
      .closest('section')!
      .querySelectorAll('button');
    expect(months).toHaveLength(12);
    expect(months[11].getAttribute('aria-label')).toBe('Dec 2026, −$250');
    expect(months[11].getAttribute('aria-pressed')).toBe('true');
    expect(elm.getByText('Dec 2026').parentElement!.textContent).toBe('Dec 2026 −$250');
    fireEvent.pointerEnter(months[10], { pointerType: 'mouse' });
    expect(elm.getByText('Nov 2026').parentElement!.textContent).toBe('Nov 2026 $800');
    fireEvent.click(months[10]);
    expect(address()).toBe('/money?property=elm&when=2026-11');
    expect(elm.getByRole('banner').textContent).toBe('18 Elm Street1 home$800 left');
  });
});

describe('costs', () => {
  it('are shown one by one where somebody asks for them', async () => {
    show();
    await userEvent.click(button(/^Repairs/));
    expect(mocks.costs).toHaveBeenLastCalledWith(null, 'REPAIRS', '2026-12');
    const cost = await screen.findByRole('button', { name: /^18 Elm Street.*front lock$/ });
    expect(cost.textContent).toBe('18 Elm Street$750Dec 4 · Keyline Services · New front lock');
    await userEvent.click(screen.getByRole('link', { name: '18 Elm Street' }));
    expect(mocks.costs).toHaveBeenLastCalledWith('elm', 'REPAIRS', '2026-12');
    expect(await screen.findByRole('button', { name: /^Keyline Services/ })).toHaveProperty(
      'textContent',
      'Keyline Services$750Dec 4 · New front lock',
    );
    await userEvent.click(button(/^Repairs/));
    expect(screen.queryByRole('button', { name: /^Keyline Services/ })).toBeNull();
  });

  it('that are too many, or did not come, have a way on', async () => {
    mocks.costs.mockRejectedValueOnce(new Error('offline'));
    show('/money?property=elm&when=2026');
    await userEvent.click(button(/^Repairs/));
    expect((await screen.findByRole('alert')).textContent).toContain('Could not be loaded');
    mocks.costs.mockResolvedValue({ entries: [lock], more: true });
    await userEvent.click(button('Try again'));
    expect((await screen.findByRole('link', { name: 'Show all' })).getAttribute('href')).toBe(
      '/returns?property=elm&period=CUSTOM&from=2026-01&to=2026-12&category=REPAIRS#expenses',
    );
  });

  it('are written down for the property that is open', async () => {
    mocks.saveCost.mockResolvedValueOnce({ problems: { amount: 'Enter an amount, like 250.00.' } });
    mocks.saveCost.mockResolvedValue({ saved: true });
    show('/money?property=elm');
    await add('cost');
    const elm = beside('18 Elm Street');
    expect(elm.getByRole('heading', { name: 'New cost' })).toBeTruthy();
    expect(elm.queryByRole('combobox', { name: 'Property' })).toBeNull();
    expect(elm.getByLabelText('Date')).toHaveProperty('value', '2026-12-24');
    await userEvent.selectOptions(elm.getByRole('combobox', { name: 'Category' }), 'Utilities');
    await pressButton('Save cost');
    const amount = elm.getByRole('textbox', { name: 'Amount' });
    expect(document.activeElement).toBe(amount);
    await userEvent.type(amount, '42.10');
    await pressButton('Save cost');
    expect(sent(mocks.saveCost)).toEqual([
      null,
      {
        propertyId: 'elm',
        category: 'UTILITIES',
        amount: '42.10',
        occurredOn: '2026-12-24',
        everyMonths: '',
        vendor: '',
        description: '',
      },
    ]);
    expect(await screen.findByText('Cost added')).toBeTruthy();
    expect(mocks.load).toHaveBeenCalledTimes(1);
    expect(elm.queryByRole('heading', { name: 'New cost' })).toBeNull();
    // It is among the sums that are shown.
    expect(screen.queryByRole('button', { name: 'Show' })).toBeNull();
  });

  it('of one home say so, and are moved to another', async () => {
    mocks.saveCost.mockResolvedValue({ saved: true });
    const own = {
      ...{ ...lock, propertyId: 'maple', propertyName: 'Maple Court' },
      ...{ unitId: 'maple-4b', unitNumber: '4B' },
    };
    mocks.costs.mockResolvedValue({ entries: [own], more: false });
    show();
    await userEvent.click(button(/^Repairs/));
    const cost = await screen.findByRole('button', { name: /^Maple Court 4B/ });
    expect(cost.textContent).toBe('Maple Court 4B$750Dec 4 · Keyline Services · New front lock');
    await userEvent.click(screen.getByRole('link', { name: 'Maple Court' }));
    const line = await screen.findByRole('button', { name: /^Keyline Services/ });
    expect(line.textContent).toBe('Keyline Services$750Dec 4 · Unit 4B · New front lock');
    await userEvent.click(line);
    const home = beside('Maple Court').getByRole('combobox', { name: 'Home' });
    expect(home).toHaveProperty('value', 'maple-4b');
    await userEvent.selectOptions(home, 'Unit 2A');
    await pressButton('Save cost');
    expect(sent(mocks.saveCost)).toMatchObject([
      'cost-lock',
      { propertyId: 'maple', unitId: 'maple-2a' },
    ]);
  });

  it('are written down for one home of the property that is open', async () => {
    mocks.saveCost.mockResolvedValue({ saved: true });
    show('/money?property=maple');
    await add('cost', 'Maple Court');
    const maple = beside('Maple Court');
    expect(maple.queryByRole('combobox', { name: 'Property' })).toBeNull();
    const home = maple.getByRole('combobox', { name: 'Home' }) as HTMLSelectElement;
    expect([...home.options].map(({ textContent }) => textContent)).toEqual([
      ...['Whole building', 'Unit 2A', 'Unit 4B'],
    ]);
    await userEvent.selectOptions(home, 'Unit 4B');
    await pressButton('Save cost');
    expect(sent(mocks.saveCost)[1]).toMatchObject({ propertyId: 'maple', unitId: 'maple-4b' });
  });

  it('from another month can be found right away', async () => {
    mocks.saveCost.mockResolvedValue({ saved: true });
    show('/money?property=elm&when=2026-11');
    await add('cost');
    const elm = beside('18 Elm Street');
    // Most likely it is from the month that is shown.
    expect(elm.getByLabelText('Date')).toHaveProperty('value', '2026-11-30');
    fireEvent.change(elm.getByLabelText('Date'), { target: { value: '2026-12-02' } });
    await pressButton('Save cost');
    await userEvent.click(await screen.findByRole('button', { name: 'Show' }));
    expect(address()).toBe('/money?property=elm');
  });

  it('are added from anywhere, for the property that is chosen', async () => {
    mocks.saveCost.mockResolvedValue({ saved: true });
    show('/money?add=cost');
    expect(address()).toBe('/money?property=all');
    const all = beside('All homes');
    expect(all.getByRole('heading', { name: 'New cost' })).toBeTruthy();
    await userEvent.selectOptions(all.getByRole('combobox', { name: 'Property' }), 'Maple Court');
    await pressButton('Save cost');
    expect(sent(mocks.saveCost)[1]).toMatchObject({ propertyId: 'maple' });
    expect(await screen.findByText('Cost added')).toBeTruthy();

    // The menu opens it in place, also where a property is open.
    await userEvent.click(screen.getByRole('link', { name: '18 Elm Street' }));
    const link = document.createElement('a');
    link.href = '/money?add=cost';
    document.body.append(link);
    link.addEventListener('click', (event) => follow(event as never, '/money?add=cost'));
    fireEvent.click(link);
    link.remove();
    expect(address()).toBe('/money?property=all');
    expect(beside('All homes').getByRole('combobox', { name: 'Property' })).toBeTruthy();
    // Back closes the form together with its panel.
    act(() => {
      window.history.replaceState(null, '', '/money');
      fireEvent.popState(window);
    });
    expect(screen.queryByRole('heading', { name: 'New cost' })).toBeNull();
  });

  it('are put right, moved to another property, and removed', async () => {
    mocks.saveCost.mockResolvedValue({ saved: true });
    mocks.removeCost.mockResolvedValue(undefined);
    show('/money?property=elm');
    await userEvent.click(button(/^Repairs/));
    await userEvent.click(await screen.findByRole('button', { name: /^Keyline Services/ }));
    let elm = beside('18 Elm Street');
    expect(elm.getByRole('heading', { name: 'Cost' })).toBeTruthy();
    expect(elm.getByRole('textbox', { name: 'Amount' })).toHaveProperty('value', '750.00');
    await userEvent.selectOptions(elm.getByRole('combobox', { name: 'Property' }), 'Maple Court');
    await pressButton('Save cost');
    expect(sent(mocks.saveCost)).toMatchObject([
      'cost-lock',
      { propertyId: 'maple', vendor: 'Keyline Services' },
    ]);
    expect(await screen.findByText('Cost saved')).toBeTruthy();
    // The list is loaded again as well.
    await waitFor(() => expect(mocks.costs).toHaveBeenCalledTimes(2));
    await userEvent.click(screen.getByRole('button', { name: 'Show' }));
    expect(address()).toBe('/money?property=maple');

    await userEvent.click(screen.getByRole('link', { name: '18 Elm Street' }));
    await userEvent.click(await screen.findByRole('button', { name: /^Keyline Services/ }));
    elm = beside('18 Elm Street');
    await userEvent.click(elm.getByRole('button', { name: 'Remove' }));
    const sure = within(await screen.findByRole('dialog', { name: 'Remove this cost?' }));
    expect(sure.getByText('$750.00 · Dec 4, 2026')).toBeTruthy();
    await userEvent.click(sure.getByRole('button', { name: 'Remove' }));
    expect(mocks.removeCost).toHaveBeenCalledWith('cost-lock');
    expect(await screen.findByText('Cost removed')).toBeTruthy();
  });

  it('stay in the form when they could not be saved', async () => {
    mocks.saveCost.mockRejectedValue(new Error('offline'));
    show('/money?property=elm');
    await add('cost');
    const elm = beside('18 Elm Street');
    await userEvent.type(elm.getByRole('textbox', { name: 'Amount' }), '12');
    await pressButton('Save cost');
    expect(elm.getByRole('alert').textContent).toBe('The cost could not be saved. Try again.');
    expect(elm.getByRole('textbox', { name: 'Amount' })).toHaveProperty('value', '12');
    await userEvent.click(elm.getByRole('button', { name: 'Cancel' }));
    expect(elm.queryByRole('heading', { name: 'New cost' })).toBeNull();
  });
});

describe('costs that repeat', () => {
  const books = () => money({ repeating: [pest, policy] });

  it('stand beside the property with what is due next, if there are any', async () => {
    show('/money', books());
    expect(part('Repeating costs', 'All homes')).toEqual([
      'Repeating costs',
      '18 Elm Street$45 a monthRepairs · Pest control · Next Jan 5, 2027',
      'Maple Court$2,400 a yearInsurance · Plain Insurance · Next Nov 2, 2027',
    ]);
    await userEvent.click(screen.getByRole('link', { name: '18 Elm Street' }));
    expect(part('Repeating costs', '18 Elm Street')).toEqual([
      'Repeating costs',
      'Repairs$45 a monthPest control · Next Jan 5, 2027',
    ]);
    cleanup();
    show('/money?property=elm');
    expect(screen.queryByRole('heading', { name: 'Repeating costs' })).toBeNull();
  });

  it('say which home they are for', () => {
    const own = { ...policy, unitId: 'maple-4b', unitNumber: '4B' };
    show('/money', money({ repeating: [own] }));
    expect(part('Repeating costs', 'All homes')).toEqual([
      'Repeating costs',
      'Maple Court 4B$2,400 a yearInsurance · Plain Insurance · Next Nov 2, 2027',
    ]);
    cleanup();
    show('/money?property=maple', money({ repeating: [own] }));
    expect(part('Repeating costs', 'Maple Court')).toEqual([
      'Repeating costs',
      'Insurance$2,400 a yearUnit 4B · Plain Insurance · Next Nov 2, 2027',
    ]);
  });

  it('are changed from their next time on, or stopped', async () => {
    mocks.saveRepeating.mockResolvedValue({ saved: true });
    mocks.stopRepeating.mockResolvedValue(undefined);
    mocks.load.mockResolvedValue(books());
    show('/money?property=elm', books());
    const elm = beside('18 Elm Street');
    const open = () => userEvent.click(elm.getByRole('button', { name: /^Repairs\$45 a month/ }));
    await open();
    expect(elm.getByRole('heading', { name: 'Repeating cost' })).toBeTruthy();
    expect(elm.getByLabelText('Next')).toHaveProperty('value', '2027-01-05');
    const amount = elm.getByRole('textbox', { name: 'Amount' });
    await userEvent.clear(amount);
    await userEvent.type(amount, '50');
    await pressButton('Save cost');
    expect(sent(mocks.saveRepeating)).toEqual([
      'every-month',
      {
        propertyId: 'elm',
        category: 'REPAIRS',
        amount: '50',
        everyMonths: '1',
        nextOn: '2027-01-05',
        endsOn: '',
        vendor: '',
        description: 'Pest control',
      },
    ]);
    expect(await screen.findByText('Cost saved')).toBeTruthy();
    expect(mocks.load).toHaveBeenCalledTimes(1);

    mocks.load.mockResolvedValue(money());
    await open();
    await userEvent.click(elm.getByRole('button', { name: 'Stop repeating' }));
    const sure = within(await screen.findByRole('dialog', { name: 'Stop repeating this cost?' }));
    expect(sure.getByText('What was entered so far stays.')).toBeTruthy();
    await userEvent.click(sure.getByRole('button', { name: 'Stop repeating' }));
    expect(mocks.stopRepeating).toHaveBeenCalledWith('every-month');
    expect(await screen.findByText('No longer repeats')).toBeTruthy();
    expect(elm.queryByRole('heading', { name: 'Repeating costs' })).toBeNull();
  });

  it('are opened from one of them', async () => {
    mocks.costs.mockResolvedValue({
      entries: [{ ...lock, repeatingCostId: 'every-month' }],
      more: false,
    });
    show('/money?property=elm', books());
    await userEvent.click(button(/^Repairs\$750/));
    await userEvent.click(await screen.findByRole('button', { name: /^Keyline Services/ }));
    const elm = beside('18 Elm Street');
    expect(elm.queryByRole('combobox', { name: 'Repeats' })).toBeNull();
    await userEvent.click(elm.getByRole('button', { name: 'Change repeating cost' }));
    expect(elm.queryByRole('heading', { name: 'Cost' })).toBeNull();
    expect(elm.getByRole('heading', { name: 'Repeating cost' })).toBeTruthy();
    // Back to the property without a change.
    await userEvent.click(elm.getByRole('button', { name: 'Cancel' }));
    expect(elm.getByRole('heading', { name: 'Repeating costs' })).toBeTruthy();
  });
});

describe('the receipts of a cost', () => {
  it('are kept with it, and show in the list that it has some', async () => {
    const asked: string[] = [];
    vi.stubGlobal('fetch', async (address: string, { method, body }: RequestInit) => {
      const file = (body as FormData | undefined)?.get('file') as File | undefined;
      asked.push([method, address, file?.name].filter(Boolean).join(' '));
      return asked.length === 1
        ? new Response(null, { status: 500 })
        : Response.json({ file: { id: 'd2', name: 'lock.pdf' } });
    });
    mocks.saveCost.mockResolvedValue({ saved: true, id: 'cost-lock' });
    mocks.costs.mockResolvedValue({
      entries: [{ ...lock, receipts: [{ id: 'd1', name: 'key.png' }] }],
      more: false,
    });
    show('/money?property=elm');
    await userEvent.click(button(/^Repairs/));
    const cost = await screen.findByRole('button', { name: /^Keyline Services/ });
    expect(cost.querySelector('svg')).toBeTruthy();
    await userEvent.click(cost);
    const elm = beside('18 Elm Street');
    expect(elm.getByRole('link', { name: 'key.png' }).getAttribute('href')).toBe(
      '/api/files/d1/preview',
    );
    await userEvent.upload(
      elm.getByLabelText('Add receipt'),
      new File(['%PDF'], 'lock.pdf', { type: 'application/pdf' }),
    );
    await pressButton('Save cost');
    expect(
      await screen.findByText('The cost is saved, but not its receipts. Try again.'),
    ).toBeTruthy();
    // The books behind the form are right already, and the form is still there.
    expect(mocks.load).toHaveBeenCalledTimes(1);
    await pressButton('Save cost');
    expect(await screen.findByText('Cost saved')).toBeTruthy();
    expect(asked).toEqual(['POST /api/files lock.pdf', 'POST /api/files lock.pdf']);
    expect(mocks.load).toHaveBeenCalledTimes(2);
  });
});

describe('other income', () => {
  /** The building has a laundry room, and lets a parking space to somebody next door. */
  const books = () => {
    const [elm, maple] = money().books;
    const otherIncome = {
      PARKING: { '2026-12': 12_000 },
      LAUNDRY: { '2026-11': 21_000, '2026-12': 24_050 },
    };
    return money({ books: [elm, { ...maple, otherIncome }], repeatingIncome: [space] });
  };

  it('is a part of what is left, between the rent and the costs', async () => {
    show('/money', books());
    expect(
      words(within(screen.getByRole('list', { name: 'All homes' })).getAllByRole('listitem')),
    ).toEqual(['Rent$23,800', 'Other$361', 'Costs−$3,450', 'Loans−$1,000', 'Left$19,711']);
    expect(rows()).toEqual([
      'Property | Rent | Other | Costs | Loan | Left | Return',
      '18 Elm Street | $1,800 | $0 | $1,050 | $1,000 | −$250 | 0.6%',
      'Maple Court | $22,000 | $361 | $2,400 | $0 | $19,961 | —',
      'All homes | $23,800 | $361 | $3,450 | $1,000 | $19,711 | 0.6%',
    ]);
    // The largest comes first, and what comes back follows.
    expect(part('Other income', 'All homes')).toEqual([
      'Other incomeAdd',
      'Laundry$241',
      'Parking$120',
    ]);
    expect(part('Repeating income', 'All homes')).toEqual([
      'Repeating income',
      'Maple Court$120 a monthParking · Sunrise Bakery · Next Jan 5, 2027',
    ]);
    await userEvent.click(screen.getByRole('link', { name: '18 Elm Street' }));
    // The house has none, but the columns stay.
    expect(part('Other income', '18 Elm Street')).toEqual(['Other incomeAdd']);
    expect(screen.queryByRole('heading', { name: 'Repeating income' })).toBeNull();
    expect(rows()[0]).toBe('Property | Rent | Other | Costs | Loan | Left | Return');
    await userEvent.click(button('Earlier month'));
    expect(rows()[2]).toBe('Maple Court | $20,000 | $210 | $400 | $0 | $19,810 | —');
  });

  it('is shown one by one where somebody asks for it', async () => {
    mocks.income.mockResolvedValue({ entries: [parked], more: true });
    show('/money', books());
    await userEvent.click(button(/^Parking\$120$/));
    expect(mocks.income).toHaveBeenLastCalledWith(null, 'PARKING', '2026-12');
    expect(mocks.costs).not.toHaveBeenCalled();
    const time = await screen.findByRole('button', { name: /^Maple Court.*Space 9$/ });
    expect(time.textContent).toBe('Maple Court$120Dec 5 · Sunrise Bakery · Space 9');
    expect(screen.getByRole('link', { name: 'Show all' }).getAttribute('href')).toBe(
      '/returns?period=CUSTOM&from=2026-12&to=2026-12&list=income&category=PARKING#income',
    );
    await userEvent.click(screen.getByRole('link', { name: 'Maple Court' }));
    expect(mocks.income).toHaveBeenLastCalledWith('maple', 'PARKING', '2026-12');
    expect(await screen.findByRole('button', { name: /^Sunrise Bakery/ })).toHaveProperty(
      'textContent',
      'Sunrise Bakery$120Dec 5 · Space 9',
    );
    // A cost can be open beside it.
    await userEvent.click(button(/^Repairs/));
    expect(await screen.findByRole('button', { name: /^Keyline Services/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Sunrise Bakery/ })).toBeTruthy();
  });

  it('is written down for the property that is open, or one of its homes', async () => {
    mocks.saveIncome.mockResolvedValueOnce({ problems: { category: 'Choose a category.' } });
    mocks.saveIncome.mockResolvedValue({ saved: true });
    show('/money?property=maple');
    await add('income', 'Maple Court');
    const maple = beside('Maple Court');
    expect(maple.getByRole('heading', { name: 'New income' })).toBeTruthy();
    const category = maple.getByRole('combobox', { name: 'Category' }) as HTMLSelectElement;
    expect([...category.options].slice(1).map(({ textContent }) => textContent)).toEqual([
      ...['Fees', 'Laundry', 'Parking', 'Storage', 'Vending machines', 'Other'],
    ]);
    // Nobody keeps a receipt for what they were paid.
    expect(maple.queryByLabelText('Add receipt')).toBeNull();
    await userEvent.type(maple.getByRole('textbox', { name: 'Amount' }), '35');
    await pressButton('Save income');
    expect(maple.getByText('Choose a category.')).toBeTruthy();
    await userEvent.selectOptions(category, 'Storage');
    await userEvent.selectOptions(maple.getByRole('combobox', { name: 'Home' }), 'Unit 4B');
    await userEvent.type(maple.getByRole('textbox', { name: /^Paid by/ }), 'Nadia Brandt');
    await pressButton('Save income');
    expect(sent(mocks.saveIncome)).toEqual([
      null,
      {
        propertyId: 'maple',
        unitId: 'maple-4b',
        category: 'STORAGE',
        amount: '35',
        receivedOn: '2026-12-24',
        everyMonths: '',
        payer: 'Nadia Brandt',
        description: '',
      },
    ]);
    expect(await screen.findByText('Income added')).toBeTruthy();
    expect(mocks.load).toHaveBeenCalledTimes(1);
    expect(mocks.saveCost).not.toHaveBeenCalled();
    expect(maple.queryByRole('heading', { name: 'New income' })).toBeNull();
  });

  it('is added from anywhere, and from another month it can be found right away', async () => {
    mocks.saveIncome.mockResolvedValue({ saved: true });
    show('/money?add=income');
    expect(address()).toBe('/money?property=all');
    const all = beside('All homes');
    expect(all.getByRole('heading', { name: 'New income' })).toBeTruthy();
    await userEvent.selectOptions(all.getByRole('combobox', { name: 'Property' }), 'Maple Court');
    fireEvent.change(all.getByLabelText('Date'), { target: { value: '2026-11-08' } });
    await pressButton('Save income');
    await userEvent.click(await screen.findByRole('button', { name: 'Show' }));
    expect(address()).toBe('/money?property=all&when=2026-11');
  });

  it('is put right, moved and removed', async () => {
    mocks.saveIncome.mockResolvedValue({ saved: true });
    mocks.removeIncome.mockResolvedValue(undefined);
    mocks.load.mockResolvedValue(books());
    show('/money?property=maple', books());
    const open = async () => {
      await userEvent.click(await screen.findByRole('button', { name: /^Sunrise Bakery/ }));
      return beside('Maple Court');
    };
    await userEvent.click(button(/^Parking\$120$/));
    let maple = await open();
    expect(maple.getByRole('heading', { name: 'Income' })).toBeTruthy();
    expect(maple.getByRole('textbox', { name: 'Amount' })).toHaveProperty('value', '120.00');
    expect(maple.getByRole('textbox', { name: /^Paid by/ })).toHaveProperty(
      'value',
      'Sunrise Bakery',
    );
    const to = maple.getByRole('combobox', { name: 'Property' });
    await userEvent.selectOptions(to, '18 Elm Street');
    await pressButton('Save income');
    expect(sent(mocks.saveIncome)).toMatchObject([
      'income-space',
      { propertyId: 'elm', payer: 'Sunrise Bakery', receivedOn: '2026-12-05' },
    ]);
    expect(await screen.findByText('Income saved')).toBeTruthy();
    await waitFor(() => expect(mocks.income).toHaveBeenCalledTimes(2));

    maple = await open();
    await userEvent.click(maple.getByRole('button', { name: 'Remove' }));
    const sure = within(await screen.findByRole('dialog', { name: 'Remove this income?' }));
    expect(sure.getByText('$120.00 · Dec 5, 2026')).toBeTruthy();
    await userEvent.click(sure.getByRole('button', { name: 'Remove' }));
    expect(mocks.removeIncome).toHaveBeenCalledWith('income-space');
    expect(mocks.removeCost).not.toHaveBeenCalled();
    expect(await screen.findByText('Income removed')).toBeTruthy();
  });

  it('that comes back is changed from its next time on, or stopped', async () => {
    mocks.saveReturning.mockResolvedValue({ saved: true });
    mocks.stopReturning.mockResolvedValue(undefined);
    mocks.load.mockResolvedValue(books());
    show('/money?property=maple', books());
    // From one of its times, or from the list.
    await userEvent.click(button(/^Parking\$120$/));
    await userEvent.click(await screen.findByRole('button', { name: /^Sunrise Bakery/ }));
    const maple = beside('Maple Court');
    await userEvent.click(maple.getByRole('button', { name: 'Change repeating income' }));
    expect(maple.queryByRole('heading', { name: 'Income' })).toBeNull();
    // Over the form, and over the list.
    expect(maple.getAllByRole('heading', { name: 'Repeating income' })).toHaveLength(2);
    const amount = maple.getByRole('textbox', { name: 'Amount' });
    await userEvent.clear(amount);
    await userEvent.type(amount, '135');
    await pressButton('Save income');
    expect(sent(mocks.saveReturning)).toEqual([
      'space-9',
      {
        propertyId: 'maple',
        unitId: '',
        category: 'PARKING',
        amount: '135',
        everyMonths: '1',
        nextOn: '2027-01-05',
        endsOn: '',
        payer: 'Sunrise Bakery',
        description: 'Space 9',
      },
    ]);
    expect(await screen.findByText('Income saved')).toBeTruthy();
    expect(mocks.saveRepeating).not.toHaveBeenCalled();

    await userEvent.click(maple.getByRole('button', { name: /^Parking\$120 a month/ }));
    await userEvent.click(maple.getByRole('button', { name: 'Stop repeating' }));
    const sure = within(await screen.findByRole('dialog', { name: 'Stop repeating this income?' }));
    expect(sure.getByText('What was entered so far stays.')).toBeTruthy();
    await userEvent.click(sure.getByRole('button', { name: 'Stop repeating' }));
    expect(mocks.stopReturning).toHaveBeenCalledWith('space-9');
    expect(await screen.findByText('No longer repeats')).toBeTruthy();
  });

  it('stays in the form when it could not be saved', async () => {
    mocks.saveIncome.mockRejectedValue(new Error('offline'));
    show('/money?property=elm');
    await add('income');
    await pressButton('Save income');
    expect(beside('18 Elm Street').getByRole('alert').textContent).toBe(
      'The income could not be saved. Try again.',
    );
  });
});

describe('loans', () => {
  it('are added, put right and removed beside the property', async () => {
    mocks.saveLoan.mockResolvedValue({ saved: true });
    mocks.removeLoan.mockResolvedValue(undefined);
    show('/money?property=elm');
    await add('loan');
    const elm = beside('18 Elm Street');
    expect(elm.getByRole('heading', { name: 'New loan' })).toBeTruthy();
    await userEvent.type(elm.getByRole('textbox', { name: 'Monthly payment' }), '850');
    fireEvent.change(elm.getByLabelText('First payment'), { target: { value: '2026-10-01' } });
    await pressButton('Save loan');
    expect(sent(mocks.saveLoan)).toEqual([
      null,
      {
        propertyId: 'elm',
        monthlyPayment: '850',
        lender: '',
        firstPaymentOn: '2026-10-01',
        lastPaymentOn: '',
        loanAmount: '',
        interestRate: '',
      },
    ]);
    expect(await screen.findByText('Loan added')).toBeTruthy();

    await userEvent.click(elm.getByRole('button', { name: /^Lone Oak Bank/ }));
    expect(elm.getByRole('textbox', { name: 'Monthly payment' })).toHaveProperty(
      'value',
      '1,000.00',
    );
    await userEvent.click(elm.getByRole('button', { name: 'Remove' }));
    const sure = within(await screen.findByRole('dialog', { name: 'Remove this loan?' }));
    await userEvent.click(sure.getByRole('button', { name: 'Remove' }));
    expect(mocks.removeLoan).toHaveBeenCalledWith('loan-elm');
    expect(await screen.findByText('Loan removed')).toBeTruthy();
  });

  it('of all homes say which property they are for, and keep it', async () => {
    mocks.saveLoan.mockResolvedValue({ saved: true });
    show('/money?property=all');
    const all = beside('All homes');
    await userEvent.click(all.getByRole('button', { name: /^18 Elm Street\$1,000 a month/ }));
    expect(all.queryByRole('combobox', { name: 'Property' })).toBeNull();
    expect(all.getByRole('heading', { name: 'Loan' }).nextElementSibling!.textContent).toBe(
      '18 Elm Street',
    );
    await pressButton('Save loan');
    expect(sent(mocks.saveLoan)).toMatchObject(['loan-elm', { propertyId: 'elm' }]);
  });
});

describe('what a property is worth', () => {
  const [elm, maple] = money().books;
  const entered = { propertyId: 'elm', source: null };
  const values = [
    { ...entered, id: 'v1', on: '2025-01-03', cents: 41_500_000 },
    { ...entered, id: 'v2', on: '2026-12-01', cents: 45_000_000, source: 'Appraisal' },
  ];
  /** The house, with a loan of which $270,000 are still owed. */
  const worth = (over: Partial<Books> = {}, owedCents: number | null = 27_000_000) =>
    money({
      books: [{ ...elm, values, ...over }, maple],
      loans: [{ ...money().loans[0], owedCents }],
    });
  const bar = (panel: string) =>
    beside(panel)
      .getByRole('heading', { name: 'Value' })
      .closest('section')!
      .querySelector<HTMLElement>('i')?.style.width;

  it('is the last value, whatever month is shown, with what of it is theirs', () => {
    const purchase = { ...elm.purchase, boughtOn: '2022-03-14' };
    const expected = [
      'ValueAdd',
      'Dec 1, 2026$450,000Appraisal',
      '',
      'Equity $180,000Loans $270,000',
      'Jan 3, 2025$415,000',
      'Purchase price$400,000Mar 14, 2022 · +$50,000 since',
    ];
    for (const when of ['', '&when=2025-11']) {
      show(`/money?property=elm${when}`, worth({ purchase }));
      expect(part('Value', '18 Elm Street')).toEqual(expected);
      expect(bar('18 Elm Street')).toBe('40%');
      cleanup();
    }
    show('/money', worth());
    expect(part('Value', 'All homes')).toEqual([
      'ValueAdd',
      '1 of 2 properties$450,000',
      '',
      'Equity $180,000Loans $270,000',
    ]);
    expect(part('Loans', 'All homes')[1]).toContain('Since Nov 2025 · $270,000 owed');
    // Of $2,550 a year it is a larger part when it is worth less.
    expect(rows()[1].split(' | ').at(-1)).toBe('0.6%');
    cleanup();
    show('/money', worth({ values: [{ ...values[1], cents: 5_000_000 }] }));
    expect(rows()[1].split(' | ').at(-1)).toBe('5.1%');
  });

  it('is all theirs without a loan, and can be less than what is owed', () => {
    show('/money?property=elm', worth({}, 0));
    expect(bar('18 Elm Street')).toBeUndefined();
    cleanup();
    show('/money?property=elm', worth({ values: [{ ...values[1], cents: 20_000_000 }] }));
    expect(part('Value', '18 Elm Street')[3]).toBe('Equity −$70,000Loans $270,000');
    expect(bar('18 Elm Street')).toBe('0%');
  });

  it('asks for the amount of a loan nobody knows it of', async () => {
    show('/money?property=elm', worth({}, null));
    expect(bar('18 Elm Street')).toBeUndefined();
    await userEvent.click(button('Add loan amount'));
    expect(screen.getByRole('heading', { name: 'Loan' })).toBeTruthy();
    cleanup();
    // Of two it is the one without an amount.
    const { loans, ...rest } = worth();
    const second = {
      ...loans[0],
      id: 'second',
      lender: 'Bluebonnet Credit Union',
      owedCents: null,
    };
    show('/money?property=elm', { ...rest, loans: [...loans, second] });
    await userEvent.click(button('Add loan amount'));
    const lender = screen.getByRole<HTMLInputElement>('textbox', { name: /^Lender/ });
    expect(lender.value).toBe('Bluebonnet Credit Union');
    cleanup();
    // Before it is known what the property is worth, it wouldn't tell anything.
    const purchase = { purchasePriceCents: null };
    show('/money?property=elm', worth({ values: [], purchase }, null));
    expect(screen.queryByRole('button', { name: 'Add loan amount' })).toBeNull();
  });

  it('is entered for the property that is open, or for the one that is chosen', async () => {
    mocks.saveValue.mockResolvedValue({ saved: true });
    show('/money?property=elm', worth());
    await add('value');
    const one = beside('18 Elm Street');
    expect(one.getByRole('heading', { name: 'New value' })).toBeTruthy();
    await userEvent.type(one.getByRole('textbox', { name: 'Amount' }), '460,000');
    await userEvent.type(one.getByRole('combobox', { name: /^Source/ }), 'Broker');
    await pressButton('Save value');
    const data = { amount: '460,000', valuedOn: '2026-12-24', source: 'Broker' };
    expect(sent(mocks.saveValue)).toEqual([null, { propertyId: 'elm', ...data }]);
    expect(await screen.findByText('Value added')).toBeTruthy();
    expect(mocks.load).toHaveBeenCalledOnce();
    cleanup();

    show('/money', worth());
    await add('value', 'All homes');
    const all = beside('All homes');
    await userEvent.selectOptions(all.getByRole('combobox', { name: 'Property' }), 'maple');
    await userEvent.type(all.getByRole('textbox', { name: 'Amount' }), '2,000,000');
    await pressButton('Save value');
    expect(sent(mocks.saveValue)).toMatchObject([null, { propertyId: 'maple' }]);
  });

  it('is put right or removed', async () => {
    mocks.saveValue.mockResolvedValue({ problems: { valuedOn: 'This day has a value already.' } });
    mocks.removeValue.mockResolvedValue(undefined);
    show('/money?property=elm', worth());
    const one = beside('18 Elm Street');
    await userEvent.click(one.getByRole('button', { name: /^Jan 3, 2025/ }));
    expect(one.getByRole('heading', { name: 'Edit value' })).toBeTruthy();
    expect(one.getByRole('textbox', { name: 'Amount' })).toHaveProperty('value', '415,000.00');
    fireEvent.change(one.getByLabelText('Date'), { target: { value: '2026-12-01' } });
    await pressButton('Save value');
    expect(sent(mocks.saveValue)).toMatchObject(['v1', { valuedOn: '2026-12-01' }]);
    expect(await one.findByText('This day has a value already.')).toBeTruthy();
    await userEvent.click(one.getByRole('button', { name: 'Remove' }));
    const sure = within(await screen.findByRole('dialog', { name: 'Remove this value?' }));
    expect(sure.getByText('$415,000.00 · Jan 3, 2025')).toBeTruthy();
    await userEvent.click(sure.getByRole('button', { name: 'Remove' }));
    expect(mocks.removeValue).toHaveBeenCalledWith('v1');
    expect(await screen.findByText('Value removed')).toBeTruthy();
  });

  it('leads to the price only those who can change it', () => {
    const helper = { role: 'HELPER', areas: ['MONEY'] } as const;
    window.history.replaceState(null, '', '/money?property=elm');
    render(
      <MemberContext.Provider value={helper}>
        <ToastProvider>
          <MoneyView money={worth()} />
        </ToastProvider>
      </MemberContext.Provider>,
    );
    expect(part('Value', '18 Elm Street').at(-1)).toBe('Purchase price$400,000+$50,000 since');
    expect(beside('18 Elm Street').queryByRole('link', { name: /^Purchase price/ })).toBeNull();
    expect(beside('18 Elm Street').getByRole('button', { name: /^Jan 3, 2025/ })).toBeTruthy();
  });
});
