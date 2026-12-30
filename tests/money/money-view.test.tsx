// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  load: vi.fn(),
  costs: vi.fn(),
  saveCost: vi.fn(),
  removeCost: vi.fn(),
  saveLoan: vi.fn(),
  removeLoan: vi.fn(),
  saveRepeating: vi.fn(),
  stopRepeating: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  usePathname: () => window.location.pathname,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock('@/app/(manager)/money/actions', () => ({
  loadMoneyAction: mocks.load,
  loadCostsAction: mocks.costs,
}));
vi.mock('@/app/(manager)/returns/actions', () => ({
  saveExpenseAction: mocks.saveCost,
  removeExpenseAction: mocks.removeCost,
  saveMortgageAction: mocks.saveLoan,
  removeMortgageAction: mocks.removeLoan,
  saveRepeatingAction: mocks.saveRepeating,
  stopRepeatingAction: mocks.stopRepeating,
}));

import { MoneyView } from '@/components/money/MoneyView';
import { follow } from '@/components/shell/go';
import { ToastProvider } from '@/components/ui';
import type { ExpenseView, RepeatingView } from '@/lib/expenses/view';
import type { Money } from '@/lib/money/books';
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
  mocks.costs.mockResolvedValue({ costs: [lock], more: false });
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
/** Costs come first, then loans. */
const add = (kind: 'cost' | 'loan', panel = '18 Elm Street') =>
  userEvent.click(beside(panel).getAllByRole('button', { name: 'Add' })[kind === 'cost' ? 0 : 1]);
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
    expect(part('Costs', 'All homes')).toEqual([
      'CostsAdd',
      'Repairs$1,650',
      'Insurance$1,500',
      'Property taxes$300',
    ]);
    expect(part('Purchase price', 'All homes')).toEqual([
      'Purchase price$400,000',
      '',
      'Yours $100,000Loan $300,000',
    ]);
    expect(all.getByText('1 of 2 properties')).toBeTruthy();
    expect(part('Return', 'All homes')).toEqual([
      'ReturnLast 12 months',
      'Cap rate0.6%',
      'On your share0.6%',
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
      beside('18 Elm Street').getByRole('link', { name: '$400,000' }).getAttribute('href'),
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
      'On your share≈14.2%',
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
    expect(part('Purchase price', 'Maple Court')).toEqual(['Purchase priceAdd']);
    expect(maple.getByRole('link', { name: 'Add' }).getAttribute('href')).toBe(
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
    mocks.costs.mockResolvedValue({ costs: [lock], more: true });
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
    mocks.costs.mockResolvedValue({ costs: [own], more: false });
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
      costs: [{ ...lock, repeatingCostId: 'every-month' }],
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
      costs: [{ ...lock, receipts: [{ id: 'd1', name: 'key.png' }] }],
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
