// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  remove: vi.fn(),
  settle: vi.fn(),
  refresh: vi.fn(),
  replace: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: mocks.refresh, replace: mocks.replace }),
  usePathname: () => '/payments',
}));
vi.mock('@/app/(manager)/payments/actions', () => ({
  savePaymentAction: mocks.save,
  removePaymentAction: mocks.remove,
  settlePaymentAction: mocks.settle,
}));

import type { LedgerRowView, PaymentView } from '@/components/payments/ledger-view';
import { PaymentDialog } from '@/components/payments/PaymentDialog';
import { RecordPayment } from '@/components/payments/RecordPayment';
import { RentLedgerRows } from '@/components/payments/RentLedger';
import { ToastProvider } from '@/components/ui';

const dana = { id: 'dana', label: 'Dana Ortiz · Unit 4B', active: true, owesCents: 185_000 };
const abel = { id: 'abel', label: 'Abel Young · Unit 6', active: true, owesCents: -500 };
const omar = { id: 'omar', label: 'Omar Owes · Unit 3', active: false, owesCents: 64_200 };
const check: PaymentView = {
  id: 'p1',
  dateLabel: 'Dec 3, 2026',
  amountCents: 185_000,
  status: 'SUCCEEDED',
  method: 'Check 1042',
  reference: 'Check 1042',
  note: 'Dropped off',
  creditCents: 0,
  entry: {
    id: 'p1',
    amountCents: 185_000,
    date: '2026-12-03',
    paidWith: 'CHECK',
    checkNumber: '1042',
    note: 'Dropped off',
  },
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.save.mockResolvedValue({ saved: true });
  mocks.remove.mockResolvedValue({});
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
  };
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 22, 23, 30) });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const dialog = () => screen.getByRole('dialog', { name: /payment$/ });
const amount = () => within(dialog()).getByRole('textbox', { name: 'Amount' }) as HTMLInputElement;
const day = () => within(dialog()).getByLabelText('Date received') as HTMLInputElement;
const lease = () => within(dialog()).getByRole('combobox', { name: 'Lease' }) as HTMLSelectElement;
const method = (name: string) => within(dialog()).getByRole('radio', { name });
/** Waits for the button: it says "Saving…" until the answer to the last press is in. */
const press = async (name: string) =>
  userEvent.click(await within(dialog()).findByRole('button', { name, hidden: true }));
const sent = () => Object.fromEntries(mocks.save.mock.lastCall![1] as FormData);
const hint = () => within(dialog()).queryByText(/^Leaves /)?.textContent ?? null;

describe('recording a payment', () => {
  it('starts with what is owed and the day it is here, and asks how it was paid', async () => {
    const onClose = vi.fn();
    render(
      <ToastProvider>
        <PaymentDialog leases={[dana]} onClose={onClose} />
      </ToastProvider>,
    );
    expect(screen.getByTestId('dialog-lease').textContent).toBe('Dana Ortiz · Unit 4B');
    expect(amount().value).toBe('1,850.00');
    expect(hint()).toBeNull();
    expect([day().value, day().max]).toEqual(['2026-12-22', '2026-12-22']);
    expect(
      within(dialog())
        .getAllByRole('radio')
        .map((radio) => radio.parentElement!.textContent),
    ).toEqual(['Check', 'Cash', 'Zelle', 'Money order', 'Bank transfer', 'Other']);
    expect(within(dialog()).queryByRole('radio', { checked: true })).toBeNull();

    // Only what has a number asks for one, and what was typed survives a change of mind.
    expect(screen.queryByRole('textbox', { name: /number/ })).toBeNull();
    await userEvent.type(screen.getByRole('textbox', { name: /^Note/ }), 'Half now');
    await userEvent.click(method('Check'));
    await userEvent.type(screen.getByRole('textbox', { name: /^Check number/ }), '1042');
    await userEvent.click(method('Zelle'));
    expect(screen.queryByRole('textbox', { name: /number/ })).toBeNull();
    await userEvent.click(method('Money order'));
    expect((screen.getByRole('textbox', { name: /^Order number/ }) as HTMLInputElement).value).toBe(
      '1042',
    );
    await userEvent.click(method('Check'));

    await press('Save payment');
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(mocks.save).toHaveBeenCalledExactlyOnceWith(null, expect.any(FormData));
    expect(sent()).toEqual({
      key: expect.stringMatching(/^[0-9a-f]{24}$/),
      leaseId: 'dana',
      amount: '1,850.00',
      date: '2026-12-22',
      paidWith: 'CHECK',
      checkNumber: '1042',
      note: 'Half now',
    });
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(screen.getByText('Payment recorded')).toBeTruthy();
  });

  it('follows the lease until an amount is typed, and says what that leaves', async () => {
    render(<PaymentDialog leases={[abel, dana, omar]} leaseId="gone" onClose={vi.fn()} />);
    expect([lease().value, amount().value]).toEqual(['', '']);
    expect(
      within(within(lease()).getByRole('group', { name: 'Ended leases' }))
        .getAllByRole('option')
        .map(({ textContent }) => textContent),
    ).toEqual(['Omar Owes · Unit 3']);
    await userEvent.selectOptions(lease(), 'dana');
    expect(amount().value).toBe('1,850.00');
    await userEvent.selectOptions(lease(), 'omar');
    expect(amount().value).toBe('642.00');
    // They have credit, so nothing is expected.
    await userEvent.selectOptions(lease(), 'abel');
    expect(amount().value).toBe('');

    await userEvent.type(amount(), '100');
    expect(hint()).toBe('Leaves $105.00 credit');
    await userEvent.selectOptions(lease(), 'dana');
    expect(amount().value).toBe('100');
    expect(hint()).toBe('Leaves $1,750.00 open');
    fireEvent.change(amount(), { target: { value: '$1,850' } });
    expect(hint()).toBeNull();
    fireEvent.change(amount(), { target: { value: 'soon' } });
    expect(hint()).toBeNull();
  });

  it('keeps what was entered and goes to the first thing that is wrong', async () => {
    const onClose = vi.fn();
    render(<PaymentDialog leases={[dana]} onClose={onClose} />);
    await userEvent.type(screen.getByRole('textbox', { name: /^Note/ }), 'Half now');
    mocks.save.mockResolvedValueOnce({ problems: { paidWith: 'Choose how it was paid.' } });
    await press('Save payment');
    const methods = await waitFor(() => {
      const group = within(dialog()).getByRole('radiogroup', { name: 'Paid with' });
      expect(group.getAttribute('aria-invalid')).toBe('true');
      return group;
    });
    expect(within(methods).getByRole('alert').textContent).toBe('Choose how it was paid.');
    expect(document.activeElement).toBe(method('Check'));

    mocks.save.mockResolvedValueOnce({ problems: { date: 'This date is in the future.' } });
    await press('Save payment');
    await waitFor(() => expect(document.activeElement).toBe(day()));
    expect(methods.getAttribute('aria-invalid')).toBeNull();

    mocks.save.mockResolvedValueOnce({ problems: {}, message: 'This payment is saved already.' });
    await press('Save payment');
    await screen.findByText('This payment is saved already.');
    mocks.save.mockRejectedValueOnce(new Error('offline'));
    await press('Save payment');
    await screen.findByText('The payment could not be saved. Try again.');
    expect(sent()).toMatchObject({ amount: '1,850.00', note: 'Half now' });
    // Every try is the same payment.
    const keys = mocks.save.mock.calls.map(([, data]) => (data as FormData).get('key'));
    expect(new Set(keys).size).toBe(1);
    expect(onClose).not.toHaveBeenCalled();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it('says which rent an earlier day adds, and saves it once that is agreed', async () => {
    render(<PaymentDialog leases={[dana, abel]} leaseId="dana" onClose={vi.fn()} />);
    const adds = { from: '2026-09', until: '2026-10', cents: 370_000 };
    mocks.save.mockResolvedValue({ adds });
    fireEvent.change(day(), { target: { value: '2026-09-04' } });
    await press('Save payment');
    await screen.findByText(/Also adds rent for September – October 2026:\s\$3,700\.00/);
    expect(sent()).not.toHaveProperty('addsFrom');
    expect(hint()).toBe('Leaves $3,700.00 open');
    // Another day or lease is another question.
    fireEvent.change(day(), { target: { value: '2026-09-05' } });
    expect(screen.queryByText(/Also adds rent/)).toBeNull();
    await press('Save payment');
    await screen.findByText(/Also adds rent/);
    await userEvent.selectOptions(lease(), 'abel');
    expect(screen.queryByText(/Also adds rent/)).toBeNull();
    await userEvent.selectOptions(lease(), 'dana');
    await press('Save payment');
    await screen.findByText(/Also adds rent/);

    mocks.save.mockResolvedValue({ saved: true });
    await press('Add rent and save');
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalledOnce());
    expect(sent()).toMatchObject({ date: '2026-09-05', addsFrom: '2026-09' });
  });

  it('has nothing to fill in without a lease', async () => {
    const onClose = vi.fn();
    render(<PaymentDialog leases={[]} onClose={onClose} />);
    expect(within(dialog()).getByText('No active leases.')).toBeTruthy();
    expect(within(dialog()).queryByRole('textbox')).toBeNull();
    await userEvent.click(within(dialog()).getByText('Close', { selector: '.btn' }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('takes itself off the address when it closes', async () => {
    window.history.replaceState(null, '', '/payments?month=2026-12&filter=late&record=dana#roll');
    const { rerender } = render(<RecordPayment key="1" leases={[dana, omar]} leaseId="dana" />);
    expect(lease().value).toBe('dana');
    await press('Cancel');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(window.location.search + window.location.hash).toBe('?month=2026-12&filter=late#roll');
    expect(mocks.replace).not.toHaveBeenCalled();
    // Asked for again, it is a new payment.
    window.history.replaceState(null, '', '/payments?record=omar');
    rerender(<RecordPayment key="2" leases={[dana, omar]} leaseId="omar" />);
    expect(lease().value).toBe('omar');
    // Once it is saved the page has to be read again too, which only the router can do.
    await press('Save payment');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(mocks.replace).toHaveBeenCalledExactlyOnceWith('/payments', { scroll: false });
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(window.location.search).toBe('?record=omar');
  });
});

const history = (payments: PaymentView[], rows: LedgerRowView[] = []) =>
  render(
    <ToastProvider>
      <RentLedgerRows
        groups={[
          {
            id: 'dana',
            heading: 'Dana',
            meta: '',
            balanceCents: 0,
            active: true,
            rows,
            payments,
          },
        ]}
        groupHeadings={false}
      />
    </ToastProvider>,
  );

describe('a bank payment without an answer', () => {
  const waiting: PaymentView = {
    ...check,
    status: 'PENDING',
    reference: 'Online payment',
    method: 'Online payment',
    note: null,
    entry: null,
  };
  const december: LedgerRowView = {
    key: 'dec',
    type: 'Rent',
    description: 'December rent',
    dateLabel: 'Dec 1, 2026',
    amountCents: 185_000,
    paidCents: 0,
    balanceCents: 185_000,
    status: 'LATE',
    derived: false,
    applied: [],
  };
  const open = () =>
    userEvent.click(
      screen.getByRole('button', { name: 'Settle Online payment, Dec 3, 2026', hidden: true }),
    );
  const answer = (name: string) =>
    userEvent.click(
      within(screen.getByRole('dialog', { name: 'Did this payment arrive?' })).getByRole('button', {
        name,
      }),
    );

  it('is pointed out among the charges, and only once the bank is late', async () => {
    const { container, unmount } = history([waiting], [december]);
    expect(container.querySelector('details')?.open).toBe(false);
    expect(screen.queryByRole('button', { name: /^Settle/, hidden: true })).toBeNull();
    unmount();
    const late = history([{ ...waiting, unanswered: true }], [december]);
    expect(late.container.querySelector('details')?.open).toBe(true);
    expect(screen.getByText('Dec 3, 2026 · No answer from the bank')).toBeTruthy();
  });

  it.each([
    ['Received', true],
    ['Not received', false],
  ])('is settled by a manager: %s', async (name, received) => {
    mocks.settle.mockResolvedValue({ result: 'Payment settled' });
    history([{ ...waiting, unanswered: true }]);
    await open();
    expect(screen.getByText('$1,850.00 · Online payment · Dec 3, 2026')).toBeTruthy();
    await answer(name);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(mocks.settle).toHaveBeenCalledExactlyOnceWith('p1', received);
    expect(screen.getByText('Payment settled')).toBeTruthy();
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it('stays open and says why it can’t be settled', async () => {
    history([{ ...waiting, unanswered: true }]);
    await open();
    mocks.settle.mockResolvedValueOnce({ problem: 'The bank is still working on this payment.' });
    await answer('Not received');
    await screen.findByText('The bank is still working on this payment.');
    mocks.settle.mockRejectedValueOnce(new Error('Connection lost'));
    await answer('Received');
    await screen.findByText('The payment could not be saved. Try again.');
    expect(mocks.refresh).not.toHaveBeenCalled();
    await answer('Cancel');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('a recorded payment', () => {
  it('shows how it was paid and the note, and can be put right', async () => {
    const online = {
      ...check,
      id: 'p2',
      reference: 'Online payment',
      method: 'Online payment',
      note: null,
      entry: null,
    };
    history([check, online]);
    const [mine, theirs] = screen.getAllByRole('listitem');
    expect(within(mine).getByText('Check 1042')).toBeTruthy();
    expect(within(mine).getByText('Dec 3, 2026 · Dropped off')).toBeTruthy();
    expect(within(theirs).getByText('Dec 3, 2026')).toBeTruthy();
    expect(within(theirs).queryByRole('button')).toBeNull();

    await userEvent.click(
      within(mine).getByRole('button', { name: 'Edit Check 1042, Dec 3, 2026' }),
    );
    expect(screen.getByRole('dialog', { name: 'Edit payment' })).toBeTruthy();
    expect([amount().value, day().value]).toEqual(['1,850.00', '2026-12-03']);
    expect(method('Check')).toHaveProperty('checked', true);
    expect(within(dialog()).queryByRole('combobox')).toBeNull();
    fireEvent.change(amount(), { target: { value: '1,580' } });
    // What they owe is not known here, so nothing is said about it.
    expect(hint()).toBeNull();
    await press('Save payment');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(mocks.save).toHaveBeenCalledExactlyOnceWith('p1', expect.any(FormData));
    expect(sent()).toMatchObject({ amount: '1,580', note: 'Dropped off', checkNumber: '1042' });
    expect(screen.getByText('Payment saved')).toBeTruthy();
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it('is taken off after a second look', async () => {
    history([check]);
    await userEvent.click(screen.getByRole('button', { name: /^Edit/ }));
    await press('Remove');
    const confirm = screen.getByRole('dialog', { name: 'Remove this payment?' });
    expect(within(confirm).getByText('$1,850.00 · Dec 3, 2026')).toBeTruthy();
    expect(mocks.remove).not.toHaveBeenCalled();
    mocks.remove.mockResolvedValueOnce({ message: 'This payment was refunded or removed.' });
    await userEvent.click(within(confirm).getByRole('button', { name: 'Remove' }));
    await screen.findByText('This payment was refunded or removed.');
    expect(screen.queryByRole('dialog', { name: 'Remove this payment?' })).toBeNull();

    await press('Remove');
    await userEvent.click(
      within(screen.getByRole('dialog', { name: 'Remove this payment?' })).getByRole('button', {
        name: 'Remove',
      }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(mocks.remove).toHaveBeenLastCalledWith('p1');
    expect(screen.getByText('Payment removed')).toBeTruthy();
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });
});
