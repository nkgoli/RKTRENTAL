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
  useRouter: () => ({ refresh: mocks.refresh, replace: mocks.replace }),
}));
vi.mock('@/app/(manager)/returns/actions', () => ({
  saveMortgageAction: mocks.save,
  removeMortgageAction: mocks.remove,
}));

import { mortgageViews } from '@/lib/mortgages/view';
import { Mortgages } from '@/components/returns/Mortgages';
import { ToastProvider } from '@/components/ui';
import type { MortgageRow } from '@/lib/mortgages/service';
import { pressButton } from '../press';

const elm = { id: 'elm', name: '18 Elm Street' };
const maple = { id: 'maple', name: 'Maple Court' };
const d = (day: string) => new Date(`${day}T00:00:00.000Z`);
const loan = (over: Partial<MortgageRow> = {}): MortgageRow => ({
  id: 'm1',
  propertyId: 'maple',
  lender: 'Lone Oak Bank',
  monthlyCents: 300_000,
  firstPaymentOn: d('2022-03-01'),
  lastPaymentOn: null,
  amountCents: null,
  rate: null,
  ...over,
});
const now = new Date('2026-12-23T18:00:00Z');
const show = (rows: MortgageRow[], properties = [elm, maple], adding = false) =>
  render(
    <ToastProvider>
      <Mortgages
        mortgages={mortgageViews(rows, properties, now)}
        properties={properties}
        adding={adding}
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

const dialog = () => screen.getByRole('dialog', { name: /mortgage$/ });
const field = (name: RegExp | string) => within(dialog()).getByLabelText(name) as HTMLInputElement;
const press = (name: string) => pressButton(name, dialog());
const sent = () => Object.fromEntries(mocks.save.mock.lastCall![1] as FormData);
const rows = () => screen.queryAllByRole('listitem').map((row) => row.textContent);

describe('the mortgages of a portfolio', () => {
  it('are listed by property, with what goes on a month', () => {
    show([
      loan(),
      loan({ id: 'm2', monthlyCents: 90_050, firstPaymentOn: d('2024-07-01'), lender: null }),
      loan({ id: 'm3', monthlyCents: 5_000, lastPaymentOn: d('2024-06-01') }),
      loan({ id: 'm4', propertyId: 'elm', monthlyCents: 40_000, firstPaymentOn: null }),
      // Of a property that is not shown here.
      loan({ id: 'm5', propertyId: 'harbor' }),
    ]);
    expect(rows()).toEqual([
      '18 Elm StreetLone Oak Bank$400.00 a monthEdit',
      'Maple CourtLone Oak Bank · Since Mar 2022$3,000.00 a monthEdit',
      'Maple CourtSince Jul 2024$900.50 a monthEdit',
      'Maple CourtLone Oak Bank · Mar 2022 – Jun 2024$50.00 a monthEdit',
    ]);
    // The one that was paid off is not part of it.
    expect(screen.getByText('$4,300.50 a month')).toBeTruthy();
  });

  it('say what is still owed, where enough is known to tell', () => {
    const known = { amountCents: 100_000_00, rate: 0, monthlyCents: 100_000 };
    show([
      // Ten payments since March.
      loan({ ...known, firstPaymentOn: d('2026-03-01') }),
      loan({ ...known, id: 'm2', firstPaymentOn: d('2027-02-01'), lender: null }),
      loan({ ...known, id: 'm3', firstPaymentOn: d('2016-03-01'), lender: null }),
      loan({ ...known, id: 'm4', firstPaymentOn: d('2026-03-01'), lender: null, rate: null }),
    ]);
    expect(rows()).toEqual([
      'Maple CourtLone Oak Bank · Since Mar 2026 · $90,000 owed$1,000.00 a monthEdit',
      // It hasn't begun, and one is paid back.
      'Maple CourtSince Feb 2027 · $100,000 owed$1,000.00 a monthEdit',
      'Maple CourtSince Mar 2016$1,000.00 a monthEdit',
      'Maple CourtSince Mar 2026$1,000.00 a monthEdit',
    ]);
  });

  it('of one property go by their lender', () => {
    show([loan(), loan({ id: 'm2', lender: null })], [maple]);
    expect(screen.getByRole('heading', { name: 'Mortgage' })).toBeTruthy();
    expect(rows()).toEqual([
      'Lone Oak BankSince Mar 2022$3,000.00 a monthEdit',
      'MortgageSince Mar 2022$3,000.00 a monthEdit',
    ]);
    expect(screen.getByRole('button', { name: 'Edit Lone Oak Bank, Since Mar 2022' })).toBeTruthy();
  });

  it('can be none', () => {
    show([]);
    expect(screen.getByText('None entered.')).toBeTruthy();
    expect(screen.queryByRole('list')).toBeNull();
  });
});

describe('entering a mortgage', () => {
  it('asks for the property, the payment and its first day', async () => {
    show([]);
    await userEvent.click(screen.getByRole('button', { name: 'Add mortgage' }));
    const properties = within(field('Property')).getAllByRole('option');
    expect(properties.map((option) => option.textContent)).toEqual([
      'Choose a property',
      '18 Elm Street',
      'Maple Court',
    ]);
    await userEvent.selectOptions(field('Property'), 'elm');
    await userEvent.type(field('Monthly payment'), '1,850.00');
    await userEvent.type(field(/^Lender/), 'Lone Oak Bank');
    await userEvent.type(field('First payment'), '2022-03-01');
    await press('Add mortgage');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(mocks.save).toHaveBeenCalledExactlyOnceWith(null, expect.any(FormData));
    expect(sent()).toEqual({
      propertyId: 'elm',
      monthlyPayment: '1,850.00',
      lender: 'Lone Oak Bank',
      firstPaymentOn: '2022-03-01',
      lastPaymentOn: '',
      loanAmount: '',
      interestRate: '',
    });
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(mocks.replace).not.toHaveBeenCalled();
    expect(screen.getByText('Mortgage added')).toBeTruthy();
  });

  it('knows the property when there is only one', async () => {
    show([], [maple]);
    await userEvent.click(screen.getByRole('button', { name: 'Add mortgage' }));
    expect(within(dialog()).queryByLabelText('Property')).toBeNull();
    expect(within(dialog()).getByText('Maple Court')).toBeTruthy();
    await press('Add mortgage');
    expect(sent()).toMatchObject({ propertyId: 'maple' });
  });

  it('says what is wrong next to the field and keeps the entries', async () => {
    mocks.save.mockResolvedValue({
      problems: { monthlyPayment: 'Enter an amount.', lastPaymentOn: 'Too early.' },
    });
    show([], [maple]);
    await userEvent.click(screen.getByRole('button', { name: 'Add mortgage' }));
    await userEvent.type(field(/^Lender/), 'Lone Oak Bank');
    await press('Add mortgage');
    await waitFor(() => expect(document.activeElement).toBe(field('Monthly payment')));
    expect(within(dialog()).getByText('Enter an amount.')).toBeTruthy();
    expect(field(/^Last payment/).getAttribute('aria-invalid')).toBe('true');
    expect(field(/^Lender/).value).toBe('Lone Oak Bank');
    expect(mocks.refresh).not.toHaveBeenCalled();

    mocks.save.mockRejectedValue(new Error('offline'));
    await press('Add mortgage');
    expect(await screen.findByText('The mortgage could not be saved. Try again.')).toBeTruthy();
  });

  it('opens by link, once', async () => {
    window.history.replaceState(null, '', '/returns?property=maple&mortgage=new#mortgages');
    show([], [maple], true);
    await press('Cancel');
    expect(screen.queryByRole('dialog')).toBeNull();
    const { pathname, search, hash } = window.location;
    expect(pathname + search + hash).toBe('/returns?property=maple#mortgages');
    cleanup();

    window.history.replaceState(null, '', '/returns?property=maple&mortgage=new#mortgages');
    show([], [maple], true);
    await press('Add mortgage');
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalledOnce());
    expect(mocks.replace).toHaveBeenCalledExactlyOnceWith('/returns?property=maple#mortgages', {
      scroll: false,
    });
  });
});

describe('an entered mortgage', () => {
  const edit = () => userEvent.click(screen.getByRole('button', { name: /^Edit Maple Court/ }));

  it('can be put right', async () => {
    show([loan({ lastPaymentOn: d('2052-02-01'), amountCents: 62_800_000, rate: 4.125 })]);
    await edit();
    expect(
      [
        'Monthly payment',
        /^Lender/,
        'First payment',
        /^Last payment/,
        /^Loan amount/,
        /^Interest rate/,
      ].map((name) => field(name).value),
    ).toEqual(['3,000.00', 'Lone Oak Bank', '2022-03-01', '2052-02-01', '628,000.00', '4.125']);
    // It stays with its property.
    expect(within(dialog()).queryByLabelText('Property')).toBeNull();
    await userEvent.clear(field(/^Last payment/));
    await press('Save');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(mocks.save).toHaveBeenCalledExactlyOnceWith('m1', expect.any(FormData));
    expect(sent()).toMatchObject({ propertyId: 'maple', lastPaymentOn: '' });
    expect(screen.getByText('Mortgage saved')).toBeTruthy();
  });

  it('is removed only after a yes', async () => {
    show([loan()]);
    await edit();
    await press('Remove');
    const confirm = () => screen.getByRole('dialog', { name: 'Remove this mortgage?' });
    await userEvent.click(within(confirm()).getByRole('button', { name: 'Cancel' }));
    expect(mocks.remove).not.toHaveBeenCalled();
    await press('Remove');
    await userEvent.click(within(confirm()).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(mocks.remove).toHaveBeenCalledExactlyOnceWith('m1'));
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalledOnce());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByText('Mortgage removed')).toBeTruthy();
  });

  it('stays when removing it fails', async () => {
    mocks.remove.mockRejectedValue(new Error('offline'));
    show([loan()]);
    await edit();
    await press('Remove');
    await userEvent.click(
      within(screen.getByRole('dialog', { name: 'Remove this mortgage?' })).getByRole('button', {
        name: 'Remove',
      }),
    );
    expect(await screen.findByText('The mortgage could not be removed. Try again.')).toBeTruthy();
    expect(dialog()).toBeTruthy();
  });
});
