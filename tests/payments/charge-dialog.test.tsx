// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ save: vi.fn(), remove: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock('@/app/(manager)/payments/actions', () => ({
  saveChargeAction: mocks.save,
  removeChargeAction: mocks.remove,
}));

import type { LedgerRowView } from '@/components/payments/ledger-view';
import { RentLedgerRows } from '@/components/payments/RentLedger';
import { ToastProvider } from '@/components/ui';

const rent: LedgerRowView = {
  key: 'c1',
  chargeId: 'c1',
  byHand: false,
  type: 'Rent',
  description: 'November rent',
  dateLabel: 'Nov 1, 2026',
  amountCents: 185_000,
  paidCents: 0,
  balanceCents: 185_000,
  status: 'LATE',
  derived: false,
  applied: [],
};
const key: LedgerRowView = {
  ...rent,
  key: 'c2',
  chargeId: 'c2',
  byHand: true,
  type: 'Fee',
  description: 'Lost key',
  amountCents: 7_500,
  balanceCents: 7_500,
  status: 'DUE',
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.save.mockResolvedValue({ saved: true });
  mocks.remove.mockResolvedValue({ saved: true });
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

const show = (...rows: LedgerRowView[]) =>
  render(
    <ToastProvider>
      <RentLedgerRows
        groups={[{ id: 'L', heading: 'Unit 4B', meta: '', balanceCents: 0, active: true, rows }]}
        groupHeadings={false}
      />
    </ToastProvider>,
  );
const details = async (row: LedgerRowView) => {
  await userEvent.click(
    screen.getByRole('button', { name: new RegExp(`^Details for ${row.description}`) }),
  );
  return within(screen.getByRole('dialog', { name: row.description }));
};
const edit = async (row: LedgerRowView) => {
  await userEvent.click((await details(row)).getByRole('button', { name: 'Edit' }));
  // One dialog at a time.
  expect(screen.queryByRole('dialog', { name: row.description })).toBeNull();
  return within(screen.getByRole('dialog', { name: 'Edit charge' }));
};
const sent = (action = mocks.save) => Object.fromEntries(action.mock.lastCall![1] as FormData);

describe('changing a charge', () => {
  it('starts with what it is, and sends that along with the change', async () => {
    show(rent);
    const form = await edit(rent);
    expect(form.getByText('November rent · Due Nov 1, 2026')).toBeTruthy();
    const amount = form.getByRole('textbox', { name: 'Amount' }) as HTMLInputElement;
    expect(amount.value).toBe('1,850.00');
    expect(form.queryByText(/^Was /)).toBeNull();
    await userEvent.clear(amount);
    await userEvent.type(amount, '1700');
    await userEvent.type(form.getByRole('textbox', { name: /^Reason/ }), 'Heating was out');
    await userEvent.click(form.getByRole('button', { name: 'Save' }));
    await screen.findByText('Charge saved');
    expect(mocks.save).toHaveBeenCalledExactlyOnceWith('c1', expect.any(FormData));
    expect(sent()).toEqual({ was: '185000', amount: '1700', reason: 'Heating was out' });
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('waives what the lease charges, once that is confirmed', async () => {
    show(rent);
    const form = await edit(rent);
    expect(form.queryByRole('button', { name: 'Remove' })).toBeNull();
    await userEvent.type(form.getByRole('textbox', { name: /^Reason/ }), 'Moved in late');
    await userEvent.click(form.getByRole('button', { name: 'Waive' }));
    expect(mocks.save).not.toHaveBeenCalled();
    const question = within(screen.getByRole('dialog', { name: 'Waive this charge?' }));
    expect(question.getByText('November rent · $1,850.00')).toBeTruthy();
    await userEvent.click(question.getByRole('button', { name: 'Waive' }));
    await screen.findByText('Charge waived');
    expect(sent()).toEqual({ was: '185000', amount: '0', reason: 'Moved in late' });
  });

  it('removes what somebody added by hand', async () => {
    show(key);
    const form = await edit(key);
    expect(form.queryByRole('button', { name: 'Waive' })).toBeNull();
    await userEvent.click(form.getByRole('button', { name: 'Remove' }));
    const question = within(screen.getByRole('dialog', { name: 'Remove this charge?' }));
    await userEvent.click(question.getByRole('button', { name: 'Remove' }));
    await screen.findByText('Charge removed');
    expect(mocks.remove).toHaveBeenCalledExactlyOnceWith('c2', expect.any(FormData));
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('stays open with what is wrong', async () => {
    mocks.save.mockResolvedValueOnce({ problems: { amount: 'Enter an amount, like 1,850.00.' } });
    show(rent);
    const form = await edit(rent);
    const amount = form.getByRole('textbox', { name: 'Amount' });
    await userEvent.clear(amount);
    await userEvent.click(form.getByRole('button', { name: 'Save' }));
    await form.findByText('Enter an amount, like 1,850.00.');
    await waitFor(() => expect(document.activeElement).toBe(amount));
    await form.findByRole('button', { name: 'Save' });

    // The question closes again, so that the answer can be read.
    mocks.save.mockResolvedValueOnce({
      problems: {},
      message: 'This charge has changed. Reload the page.',
    });
    await userEvent.click(form.getByRole('button', { name: 'Waive' }));
    await userEvent.click(
      within(screen.getByRole('dialog', { name: 'Waive this charge?' })).getByRole('button', {
        name: 'Waive',
      }),
    );
    await form.findByText('This charge has changed. Reload the page.');
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Waive this charge?' })).toBeNull(),
    );
    mocks.save.mockRejectedValueOnce(new Error('offline'));
    await userEvent.click(await form.findByRole('button', { name: 'Save' }));
    await form.findByText('The charge could not be saved. Try again.');
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it('shows what a waived one was, and can bring it back', async () => {
    const waived: LedgerRowView = {
      ...rent,
      amountCents: 0,
      balanceCents: 0,
      originalCents: 185_000,
      status: 'WAIVED',
    };
    show(waived);
    const row = screen.getByRole('listitem');
    expect(within(row).getByText('Waived')).toBeTruthy();
    expect(within(row).getByText('Was $1,850.00')).toBeTruthy();
    const facts = await details(waived);
    expect(facts.queryByText('Payments applied')).toBeNull();
    await userEvent.click(facts.getByRole('button', { name: 'Edit' }));
    const form = within(screen.getByRole('dialog', { name: 'Edit charge' }));
    expect(form.getByRole('textbox', { name: 'Amount' })).toHaveProperty('value', '0.00');
    expect(form.getByText('Was $1,850.00')).toBeTruthy();
    expect(form.queryByRole('button', { name: 'Waive' })).toBeNull();
  });

  it('is not for rent that is yet to be charged, or a deposit that went back', async () => {
    const ahead: LedgerRowView = {
      ...rent,
      key: 'rent:L:2027-01',
      chargeId: undefined,
      byHand: undefined,
      description: 'January rent',
      status: 'SCHEDULED',
      derived: true,
    };
    const returned: LedgerRowView = {
      ...rent,
      key: 'c3',
      chargeId: 'c3',
      description: 'Security deposit',
      status: 'RETURNED',
    };
    show(ahead, returned);
    for (const row of [ahead, returned]) {
      const facts = await details(row);
      expect(facts.queryByRole('button', { name: 'Edit' })).toBeNull();
      await userEvent.click(facts.getByRole('button', { name: 'Done' }));
    }
  });
});
