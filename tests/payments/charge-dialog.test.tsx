// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ save: vi.fn(), end: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock('@/lib/local-day', () => ({ localToday: () => '2026-12-22' }));
vi.mock('@/app/(manager)/payments/actions', () => ({
  saveChargeAction: mocks.save,
  endChargeAction: mocks.end,
  saveExtraAction: vi.fn(),
  removeExtraAction: vi.fn(),
  // Asked as soon as the form is open. What comes each month is in monthly-charges.test.tsx.
  extraChoicesAction: async () => null,
}));

import { AddCharge } from '@/components/payments/ChargeDialog';
import { toLedgerRows, type LedgerRowView } from '@/components/payments/ledger-view';
import { RentLedgerRows } from '@/components/payments/RentLedger';
import { ToastProvider } from '@/components/ui';
import { buildLeaseStatement, type LedgerCharge, type RentSchedule } from '@/lib/ledger';
import { browserParts } from '../lease-editor/fixture';
import { pressButton } from '../press';

const d = (day: string) => new Date(`${day}T00:00:00.000Z`);
const lease: RentSchedule = {
  ...{ id: 'L', status: 'ACTIVE', startDate: d('2026-11-01'), endDate: d('2027-10-31') },
  ...{ monthlyRentCents: 185_000, lateFeeCents: 7_500, graceDays: 5, rentDueDay: 1 },
  ...{ steps: null, extras: [], term: 'FIXED', nextStart: null },
};
/** The ledger's rows on December 22, 2026, as the browser gets them. */
const rowsOf = (...charges: LedgerCharge[]) =>
  toLedgerRows(buildLeaseStatement({ lease, charges, payments: [], asOf: d('2026-12-22') }).rows);
const rentCharge: LedgerCharge = {
  ...{ id: 'c1', leaseId: 'L', kind: 'RENT', amountCents: 185_000 },
  ...{ dueDate: d('2026-12-01'), description: 'rent:L:2026-12' },
};
const keyCharge: LedgerCharge = {
  ...{ id: 'c2', leaseId: 'L', kind: 'OTHER', amountCents: 7_500 },
  ...{ dueDate: d('2026-12-10'), description: 'Lost key' },
};
const one = (charge: LedgerCharge) =>
  rowsOf(rentCharge, charge).find(({ key }) => key === charge.id)!;
const rent = one(rentCharge);
const key = one(keyCharge);

beforeEach(() => {
  vi.resetAllMocks();
  browserParts();
  mocks.save.mockResolvedValue({ saved: true });
  mocks.end.mockResolvedValue({});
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
type Form = Awaited<ReturnType<typeof edit>>;
const box = (form: Form, name: string | RegExp) =>
  form.getByRole('textbox', { name }) as HTMLInputElement;
const day = (form: Form, label: string | RegExp) => form.getByLabelText(label) as HTMLInputElement;
const type = async (input: HTMLInputElement, text: string) => {
  await userEvent.clear(input);
  await userEvent.type(input, text);
};
const sent = () => Object.fromEntries(mocks.save.mock.lastCall![1] as FormData);

describe('changing what the lease charges', () => {
  it('starts with what it is, and sends that along with the change', async () => {
    show(rent);
    const form = await edit(rent);
    expect(form.getByText('December rent · Due Dec 1, 2026')).toBeTruthy();
    const amount = box(form, 'Amount');
    expect(amount.value).toBe('1,850.00');
    expect(form.queryByText(/^Was /)).toBeNull();
    // The lease says what it is for, and when it is due.
    expect(form.queryByLabelText('Type')).toBeNull();
    expect(form.queryByLabelText('Due')).toBeNull();
    await type(amount, '1700');
    await userEvent.type(box(form, /^Reason/), 'Heating was out');
    await userEvent.click(form.getByRole('button', { name: 'Save' }));
    await screen.findByText('Charge saved');
    expect(mocks.save).toHaveBeenCalledExactlyOnceWith('c1', expect.any(FormData));
    const was = rent.edit!.was;
    expect(sent()).toEqual({ was, amount: '1700', payBy: '', reason: 'Heating was out' });
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('gives more time to pay', async () => {
    mocks.save.mockResolvedValueOnce({ problems: { payBy: 'This is before it is due.' } });
    show(rent);
    const form = await edit(rent);
    const payBy = day(form, /^Pay by/);
    expect([payBy.value, payBy.min]).toEqual(['', '2026-12-01']);
    await type(payBy, '2026-11-30');
    await userEvent.click(form.getByRole('button', { name: 'Save' }));
    await form.findByText('This is before it is due.');
    await waitFor(() => expect(document.activeElement).toBe(payBy));
    await type(payBy, '2026-12-28');
    await pressButton('Save', screen.getByRole('dialog', { name: 'Edit charge' }));
    await screen.findByText('Charge saved');
    expect(sent()).toMatchObject({ amount: '1,850.00', payBy: '2026-12-28' });
    cleanup();

    // The ledger says so, until it is paid.
    const later = one({ ...rentCharge, payBy: d('2026-12-28') });
    show(later);
    const row = screen.getByRole('listitem');
    expect(row.textContent).toContain('Due Dec 1, 2026 · Pay by Dec 28, 2026');
    expect(row.getAttribute('data-status')).toBe('DUE');
    const facts = await details(later);
    expect(facts.getByText('Pay by Dec 28, 2026')).toBeTruthy();
    await userEvent.click(facts.getByRole('button', { name: 'Done' }));
    expect(day(await edit(later), /^Pay by/).value).toBe('2026-12-28');
    cleanup();
    show({ ...later, status: 'PAID', balanceCents: 0, paidCents: 185_000 });
    expect(screen.getByRole('listitem').textContent).not.toContain('Pay by');
  });

  it('waives it, once that is confirmed', async () => {
    show(rent);
    const form = await edit(rent);
    expect(form.queryByRole('button', { name: 'Remove' })).toBeNull();
    await userEvent.type(box(form, /^Reason/), 'Moved in late');
    await userEvent.click(form.getByRole('button', { name: 'Waive' }));
    expect(mocks.end).not.toHaveBeenCalled();
    const question = within(screen.getByRole('dialog', { name: 'Waive this charge?' }));
    expect(question.getByText('December rent · $1,850.00')).toBeTruthy();
    await userEvent.click(question.getByRole('button', { name: 'Waive' }));
    await screen.findByText('Charge waived');
    expect(mocks.end).toHaveBeenCalledExactlyOnceWith('c1', {
      was: rent.edit!.was,
      reason: 'Moved in late',
    });
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('stays open with what is wrong', async () => {
    mocks.save.mockResolvedValueOnce({ problems: { amount: 'Enter an amount, like 1,850.00.' } });
    show(rent);
    const form = await edit(rent);
    const amount = box(form, 'Amount');
    await userEvent.clear(amount);
    await userEvent.click(form.getByRole('button', { name: 'Save' }));
    await form.findByText('Enter an amount, like 1,850.00.');
    await waitFor(() => expect(document.activeElement).toBe(amount));

    // The question closes again, so that the answer can be read.
    const outdated = 'This charge has changed. Reload the page.';
    mocks.end.mockResolvedValueOnce({ message: outdated });
    const dialog = screen.getByRole('dialog', { name: 'Edit charge' });
    await pressButton('Waive', dialog);
    await pressButton('Waive', screen.getByRole('dialog', { name: 'Waive this charge?' }));
    await form.findByText(outdated);
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Waive this charge?' })).toBeNull(),
    );
    mocks.save.mockRejectedValueOnce(new Error('offline'));
    await pressButton('Save', dialog);
    await form.findByText('The charge could not be saved. Try again.');
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it('shows what a waived one was, and can bring it back', async () => {
    const waived = one({ ...rentCharge, amountCents: 0, originalCents: 185_000 });
    show(waived);
    const row = screen.getByRole('listitem');
    expect(within(row).getByText('Waived')).toBeTruthy();
    expect(within(row).getByText('Was $1,850.00')).toBeTruthy();
    const facts = await details(waived);
    expect(facts.queryByText('Payments applied')).toBeNull();
    await userEvent.click(facts.getByRole('button', { name: 'Edit' }));
    const form = within(screen.getByRole('dialog', { name: 'Edit charge' }));
    expect(box(form, 'Amount').value).toBe('0.00');
    expect(form.getByText('Was $1,850.00')).toBeTruthy();
    expect(form.queryByRole('button', { name: 'Waive' })).toBeNull();
  });

  it('is there for rent that is still to come, and not for a deposit that went back', async () => {
    const ahead = rowsOf(rentCharge).findLast(({ description }) => description === 'January rent')!;
    expect(ahead).toMatchObject({ status: 'SCHEDULED', derived: true });
    show(ahead, { ...rent, key: 'c3', description: 'Security deposit', edit: undefined });
    const facts = await details({ ...rent, description: 'Security deposit' });
    expect(facts.queryByRole('button', { name: 'Edit' })).toBeNull();
    await userEvent.click(facts.getByRole('button', { name: 'Done' }));
    const form = await edit(ahead);
    expect(form.getByText('January rent · Due Jan 1, 2027')).toBeTruthy();
    await userEvent.click(form.getByRole('button', { name: 'Save' }));
    await screen.findByText('Charge saved');
    expect(mocks.save).toHaveBeenCalledExactlyOnceWith('rent:L:2027-01', expect.any(FormData));
    expect(sent().was).toBe(ahead.edit!.was);
  });
});

describe('changing what somebody added', () => {
  it('can change everything about it', async () => {
    show(key);
    const form = await edit(key);
    const kind = form.getByRole('combobox', { name: 'Type' }) as HTMLSelectElement;
    expect([...kind.options].map(({ text }) => text)).toEqual([
      ...['Fee', 'Rent', 'Security deposit', 'Late fee'],
    ]);
    expect([kind.value, day(form, 'Due').value]).toEqual(['OTHER', '2026-12-10']);
    expect(box(form, 'Description').value).toBe('Lost key');
    expect(form.queryByLabelText(/^Pay by/)).toBeNull();
    await userEvent.selectOptions(kind, 'Late fee');
    await type(day(form, 'Due'), '2026-12-20');
    // Its type says what it is.
    await userEvent.clear(box(form, 'DescriptionOptional'));
    await type(box(form, 'Amount'), '80');
    await userEvent.click(form.getByRole('button', { name: 'Save' }));
    await screen.findByText('Charge saved');
    expect(mocks.save).toHaveBeenCalledExactlyOnceWith('c2', expect.any(FormData));
    expect(sent()).toEqual({
      ...{ was: key.edit!.was, kind: 'LATE_FEE', date: '2026-12-20' },
      ...{ description: '', amount: '80', reason: '' },
    });
  });

  it('removes it', async () => {
    show(key);
    const form = await edit(key);
    expect(form.queryByRole('button', { name: 'Waive' })).toBeNull();
    await userEvent.click(form.getByRole('button', { name: 'Remove' }));
    const question = within(screen.getByRole('dialog', { name: 'Remove this charge?' }));
    expect(question.getByText('Lost key · $75.00')).toBeTruthy();
    await userEvent.click(question.getByRole('button', { name: 'Remove' }));
    await screen.findByText('Charge removed');
    expect(mocks.end).toHaveBeenCalledExactlyOnceWith('c2', { was: key.edit!.was, reason: '' });
    expect(mocks.save).not.toHaveBeenCalled();
  });
});

describe('adding a charge', () => {
  const now = { id: 'NOW', label: 'Unit 4B · Sam Wilson', active: true };
  const before = { id: 'BEFORE', label: 'Unit 4B · Olive Old', active: false };
  const open = async (leases = [now, before], leaseId?: string) => {
    render(
      <ToastProvider>
        <AddCharge leases={leases} leaseId={leaseId} />
      </ToastProvider>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Add charge' }));
    return within(screen.getByRole('dialog', { name: 'Add charge' }));
  };

  it('is for a lease that they choose, also for one that is over', async () => {
    mocks.save.mockResolvedValueOnce({
      problems: { leaseId: 'Choose a lease.', description: 'Say what it is for.' },
    });
    const form = await open();
    const leases = form.getByRole('combobox', { name: 'Lease' }) as HTMLSelectElement;
    expect(leases.value).toBe('');
    expect(day(form, 'Due').value).toBe('2026-12-22');
    await userEvent.click(form.getByRole('button', { name: 'Add charge' }));
    await form.findByText('Choose a lease.');
    await waitFor(() => expect(document.activeElement).toBe(leases));
    const first = sent();
    const ended = within(leases).getByRole('group', { name: 'Ended leases' });
    await userEvent.selectOptions(leases, within(ended).getByRole('option'));
    await userEvent.type(box(form, 'Description'), 'Broken door');
    await userEvent.type(box(form, 'Amount'), '240');
    await pressButton('Add charge', screen.getByRole('dialog', { name: 'Add charge' }));
    await screen.findByText('Charge added');
    expect(mocks.save).toHaveBeenLastCalledWith(null, expect.any(FormData));
    // One opening of the form is one charge, however often it is sent.
    expect(sent()).toEqual({
      ...{ key: first.key, leaseId: 'BEFORE', kind: 'OTHER', date: '2026-12-22' },
      ...{ description: 'Broken door', amount: '240' },
    });
    expect(first.key).toMatch(/^[0-9a-f]{24}$/);
  });

  it('starts with the lease that it is most likely for', async () => {
    const form = await open([now, before], 'NOW');
    expect(form.getByRole('combobox', { name: 'Lease' })).toHaveProperty('value', 'NOW');
    cleanup();
    const only = await open([before]);
    expect(only.queryByRole('combobox', { name: 'Lease' })).toBeNull();
    expect(only.getByTestId('dialog-lease').textContent).toBe('Unit 4B · Olive Old');
    await userEvent.type(box(only, 'Description'), 'Broken door');
    await userEvent.type(box(only, 'Amount'), '240');
    await userEvent.click(only.getByRole('button', { name: 'Add charge' }));
    await screen.findByText('Charge added');
    expect(sent().leaseId).toBe('BEFORE');
    cleanup();
    render(<AddCharge leases={[]} />);
    expect(screen.getByRole('button', { name: 'Add charge' })).toHaveProperty('disabled', true);
  });
});
