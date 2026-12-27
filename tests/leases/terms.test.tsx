// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ComponentProps, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  change: vi.fn<(leaseId: string, form: FormData) => Promise<unknown>>(),
  remove: vi.fn<(leaseId: string, day: string) => Promise<unknown>>(),
  refresh: vi.fn(),
}));
vi.mock('@/app/(manager)/leases/terms-actions', () => ({
  changeTermsAction: mocks.change,
  removeRentChangeAction: mocks.remove,
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));

import { EditTerms, RemoveRentChange } from '@/app/(manager)/leases/Terms';
import { ToastProvider } from '@/components/ui';
import type { TermValues } from '@/lib/leases/term-fields';
import { browserParts } from '../lease-editor/fixture';
import { pressButton } from '../press';

const show = (part: ReactNode) => render(<ToastProvider>{part}</ToastProvider>);
const dialog = () => screen.getByRole('dialog');
const field = (name: string) =>
  within(dialog()).getByLabelText(name) as HTMLInputElement | HTMLSelectElement;
const has = (name: string) => within(dialog()).queryByLabelText(name) !== null;
const type = (name: string, value: string) => fireEvent.change(field(name), { target: { value } });
const tick = (name: string) => fireEvent.click(field(name));
const save = (name = 'Save') => pressButton(name, dialog());
/** What was sent the last time: the lease, and only the fields that were changed. */
const sent = () => {
  const [leaseId, form] = mocks.change.mock.lastCall!;
  return [leaseId, Object.fromEntries(form.entries())];
};

const values: TermValues = {
  startDate: '2026-12-01',
  endDate: '2027-11-30',
  term: 'FIXED',
  monthlyRent: '1500',
  rentDueDay: '1',
  lateFee: '75',
  graceDays: '5',
  deposit: '1500',
  petDeposit: '',
  moveInFee: '',
  prorateFirstMonth: 'yes',
  prorateLastMonth: 'yes',
  occupants: '',
};
const open = (change: Partial<ComponentProps<typeof EditTerms>> = {}) => {
  show(
    <EditTerms
      leaseId="lease-1"
      values={values}
      days={['2027-01-01', '2027-02-01', '2027-03-01', '2027-04-01', '2027-05-01']}
      usual="2027-04-01"
      today="2027-03-10"
      signing={null}
      {...change}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Edit terms' }));
};

beforeEach(() => {
  vi.resetAllMocks();
  browserParts();
  mocks.change.mockResolvedValue({ saved: true });
  mocks.remove.mockResolvedValue({ saved: true });
});
afterEach(cleanup);

describe('the terms of a lease', () => {
  it('start as they are, and only what changes is saved', async () => {
    open();
    expect([field('Starts'), field('Ends'), field('Each month')].map(({ value }) => value)).toEqual(
      ['2026-12-01', '2027-11-30', '1500'],
    );
    expect(field('Due on the').value).toBe('1');
    expect(field('Late after').value).toBe('5');
    expect(field('Pet deposit').getAttribute('placeholder')).toBe('None');
    type('Late fee', '50');
    type('Late after', '3');
    type('Other occupants', 'Casey Rivera');
    // Said another way, it is the same.
    type('Deposit', '$1,500.00');
    await save();
    await screen.findByText('Terms saved');
    expect(sent()).toEqual([
      'lease-1',
      { lateFee: '50', graceDays: '3', occupants: 'Casey Rivera' },
    ]);
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('close without a word when nothing was changed', async () => {
    open();
    await save();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mocks.change).not.toHaveBeenCalled();
  });

  it('say since when another rent counts, from the next one on unless somebody says otherwise', async () => {
    open();
    expect(has('Counts from')).toBe(false);
    type('Each month', '1600');
    const from = field('Counts from') as HTMLSelectElement;
    expect([...from.options].map(({ text }) => text)).toEqual([
      ...['The start', 'Jan 1', 'Feb 1', 'Mar 1', 'Apr 1', 'May 1'],
    ]);
    expect(from.value).toBe('2027-04-01');
    // Back to what it was, there is nothing to say.
    type('Each month', '1,500.00');
    expect(has('Counts from')).toBe(false);
    type('Due on the', '15');
    type('Counts from', 'start');
    await save();
    expect(sent()).toEqual(['lease-1', { rentDueDay: '15', from: 'start' }]);
  });

  it('count from the start for a lease that has not begun', async () => {
    open({ usual: null, days: [] });
    type('Each month', '1600');
    expect(field('Counts from').value).toBe('start');
    await save();
    expect(sent()).toEqual(['lease-1', { monthlyRent: '1600', from: 'start' }]);
  });

  it('have no last day from month to month, and ask for one when it is to end after all', async () => {
    open();
    tick('Month to month');
    expect([has('Ends'), has('Continues after the end date')]).toEqual([false, false]);
    await save();
    expect(sent()).toEqual(['lease-1', { term: 'MONTHLY' }]);
    cleanup();

    mocks.change.mockResolvedValueOnce({ problems: { endDate: 'Enter the last day.' } });
    open({ values: { ...values, term: 'MONTHLY', endDate: '' } });
    expect(has('Ends')).toBe(false);
    tick('Month to month');
    // It goes on as before, only after a day that is still to be named.
    expect(field('Continues after the end date')).toHaveProperty('checked', true);
    await save();
    expect(sent()).toEqual(['lease-1', { term: 'FIXED_THEN_MONTHLY' }]);
    await waitFor(() => expect(document.activeElement).toBe(field('Ends')));
    expect(within(dialog()).getByText('Enter the last day.')).toBeTruthy();
    tick('Continues after the end date');
    type('Ends', '2027-08-31');
    await save();
    expect(sent()).toEqual(['lease-1', { term: 'FIXED', endDate: '2027-08-31' }]);
  });

  it('offer to prorate only a month that isn’t whole', async () => {
    open();
    const offered = () => [has('Prorate first month'), has('Prorate last month')];
    expect(offered()).toEqual([false, false]);
    type('Starts', '2026-12-10');
    expect(offered()).toEqual([true, false]);
    type('Ends', '2027-11-15');
    expect(offered()).toEqual([true, true]);
    // What goes on has no last month yet.
    tick('Continues after the end date');
    expect(offered()).toEqual([true, false]);
    tick('Continues after the end date');
    type('Due on the', '10');
    expect(offered()).toEqual([false, true]);
    tick('Prorate last month');
    type('Counts from', 'start');
    await save();
    expect(sent()).toEqual([
      'lease-1',
      {
        ...{ startDate: '2026-12-10', endDate: '2027-11-15', rentDueDay: '10', from: 'start' },
        prorateLastMonth: 'no',
      },
    ]);
    // Out of sight, a tick changes nothing.
    cleanup();
    open({ values: { ...values, startDate: '2026-12-10' } });
    tick('Prorate first month');
    type('Starts', '2026-12-01');
    await save();
    expect(sent()).toEqual(['lease-1', { startDate: '2026-12-01' }]);
  });

  it('say what a change does to what is owed, before it is saved', async () => {
    mocks.change.mockResolvedValueOnce({ owed: { before: 0, after: 30_000 } });
    open();
    type('Each month', '1600');
    type('Counts from', 'start');
    await save();
    const question = await within(dialog()).findByText('Owed today: $0 → $300');
    expect(mocks.refresh).not.toHaveBeenCalled();
    expect(document.activeElement?.contains(question)).toBe(true);
    // Another change is another question.
    type('Counts from', '2027-03-01');
    expect(within(dialog()).queryByText(/Owed today/)).toBeNull();
    mocks.change.mockResolvedValueOnce({ owed: { before: 5_000, after: -10_050 } });
    await save();
    expect(sent()[1]).toEqual({ monthlyRent: '1600', from: '2027-03-01' });
    await within(dialog()).findByText('Owed today: $50 → $100.50 credit');
    await save('Confirm');
    await screen.findByText('Terms saved');
    expect(sent()[1]).toEqual({ monthlyRent: '1600', from: '2027-03-01', confirmed: 'yes' });
  });

  it('say no amount to whoever doesn’t keep the books', async () => {
    mocks.change.mockResolvedValueOnce({ owed: null });
    open();
    type('Each month', '1600');
    type('Counts from', 'start');
    await save();
    await within(dialog()).findByText('This changes rent that was charged already.');
    expect(dialog().textContent).not.toContain('Owed');
  });

  it('ask what becomes of the signatures only when what they signed changes', async () => {
    open({ signing: 'signed' });
    const asks = () => within(dialog()).queryByRole('radiogroup', { name: 'Signatures' });
    expect(asks()).toBeNull();
    // Rent for a later month leaves it as it is today.
    type('Each month', '1600');
    expect(asks()).toBeNull();
    type('Counts from', '2027-03-01');
    expect(asks()).toBeTruthy();
    type('Counts from', '2027-05-01');
    type('Late fee', '50');
    expect(within(asks()!).getAllByRole('radio', { checked: false })).toHaveLength(2);
    mocks.change.mockResolvedValueOnce({ problems: { signatures: 'Choose one.' } });
    await save();
    expect(sent()[1]).toMatchObject({ signatures: '' });
    await within(asks()!).findByText('Choose one.');
    await waitFor(() => expect(document.activeElement).toBe(asks()));
    fireEvent.click(within(asks()!).getByLabelText('Agreed in writing'));
    expect(within(dialog()).queryByText('Choose one.')).toBeNull();
    await save();
    await screen.findByText('Terms saved');
    expect(sent()[1]).toEqual({
      ...{ monthlyRent: '1600', from: '2027-05-01', lateFee: '50', signatures: 'keep' },
    });
  });

  it('say that a lease that is out has to be sent again', () => {
    open({ signing: 'sent' });
    const again = /has to be sent again/;
    expect(dialog().textContent).not.toMatch(again);
    type('Deposit', '2000');
    expect(dialog().textContent).toMatch(again);
    expect(within(dialog()).queryByRole('radiogroup')).toBeNull();
  });

  it('keep what was typed when something is wrong, and say it beside the field', async () => {
    open();
    type('Each month', '0');
    mocks.change.mockResolvedValueOnce({ problems: { monthlyRent: 'Enter the rent.' } });
    await save();
    await within(dialog()).findByText('Enter the rent.');
    expect(field('Each month').value).toBe('0');
    expect(field('Each month').getAttribute('aria-invalid')).toBe('true');
    const message = 'Rent for December 2026 is paid on the current lease.';
    mocks.change.mockResolvedValueOnce({ problems: {}, message });
    await save();
    expect((await within(dialog()).findByText(message)).closest('[role="alert"]')).toBeTruthy();
    mocks.change.mockRejectedValueOnce(new Error('offline'));
    await save();
    await within(dialog()).findByText('The lease could not be saved. Try again.');
    // Closed, it starts again with what the lease says.
    await pressButton('Cancel', dialog());
    fireEvent.click(screen.getByRole('button', { name: 'Edit terms' }));
    expect(field('Each month').value).toBe('1500');
  });
});

describe('a planned rent', () => {
  it('is taken back once somebody is sure', async () => {
    const says = 'From May 1, 2027: $1,600';
    show(<RemoveRentChange leaseId="lease-1" day="2027-05-01" says={says} />);
    fireEvent.click(screen.getByRole('button', { name: `Remove: ${says}` }));
    expect(within(dialog()).getByText(says)).toBeTruthy();
    expect(mocks.remove).not.toHaveBeenCalled();
    await pressButton('Remove', dialog());
    await screen.findByText('Change removed');
    expect(mocks.remove).toHaveBeenCalledExactlyOnceWith('lease-1', '2027-05-01');
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });
});
