// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  ...{ once: vi.fn(), save: vi.fn(), remove: vi.fn() },
  ...{ choices: vi.fn(), refresh: vi.fn() },
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock('@/lib/local-day', () => ({ localToday: () => '2026-12-22' }));
vi.mock('@/app/(manager)/payments/actions', () => ({
  saveChargeAction: mocks.once,
  endChargeAction: vi.fn(),
  saveExtraAction: mocks.save,
  removeExtraAction: mocks.remove,
  extraChoicesAction: mocks.choices,
}));

import { AddCharge, type ChargeLease } from '@/components/payments/ChargeDialog';
import { toLedgerRows } from '@/components/payments/ledger-view';
import { MonthlyCharges } from '@/components/payments/MonthlyCharges';
import { RentLedgerRows } from '@/components/payments/RentLedger';
import { ToastProvider } from '@/components/ui';
import {
  buildLeaseStatement,
  missingRent,
  type LedgerCharge,
  type RentExtra,
  type RentSchedule,
} from '@/lib/ledger';
import { extraStamp, extraViews, monthsToChoose } from '@/lib/ledger/extras';
import { browserParts } from '../lease-editor/fixture';
import { pressButton } from '../press';

const d = (day: string) => new Date(`${day}T00:00:00.000Z`);
const now = d('2026-12-22');
const parking: RentExtra = {
  ...{ id: 'parking', name: 'Parking', cents: 5_000, from: null, until: null },
};
/** Off the rent of December alone. */
const off: RentExtra = {
  ...{ id: 'off', name: 'Move-in special', cents: -10_000, from: '2026-12', until: '2026-12' },
};
/** A year from November, with two months of rent on its ledger. */
const lease = (...extras: RentExtra[]): RentSchedule => ({
  ...{ id: 'L', status: 'ACTIVE', startDate: d('2026-11-01'), endDate: d('2027-10-31') },
  ...{ monthlyRentCents: 185_000, lateFeeCents: 7_500, graceDays: 5, rentDueDay: 1 },
  ...{ steps: null, extras, term: 'FIXED', nextStart: null },
});
const charged = (terms: RentSchedule): LedgerCharge[] =>
  missingRent(terms, [], '2026-11', '2026-12').map((charge) => ({
    ...charge,
    id: charge.description,
  }));
const choices = (sent = false) => ({
  ...monthsToChoose(lease(), charged(lease()), now),
  sent,
});

beforeEach(() => {
  vi.resetAllMocks();
  browserParts();
  mocks.once.mockResolvedValue({ saved: true });
  mocks.save.mockResolvedValue({ saved: true });
  mocks.remove.mockResolvedValue({ saved: true });
  mocks.choices.mockResolvedValue(choices());
});
afterEach(cleanup);

const dialog = (name: string) => screen.findByRole('dialog', { name });
const box = (name: string | RegExp) => screen.getByRole<HTMLInputElement>('textbox', { name });
const pick = (name: string) => screen.getByRole<HTMLSelectElement>('combobox', { name });
const radio = (name: string) => screen.getByRole<HTMLInputElement>('radio', { name });
const options = (name: string) =>
  [...pick(name).options].map(({ value, text }) => `${value} ${text}`.trim());
const ready = () => waitFor(() => expect(pick('Starts').value).not.toBe(''));
const sent = (action = mocks.save) => Object.fromEntries(action.mock.lastCall![1] as FormData);
const type = async (input: HTMLInputElement, text: string) => {
  await userEvent.clear(input);
  await userEvent.type(input, text);
};

describe('adding a charge', () => {
  const own: ChargeLease = { id: 'L', label: 'Unit 4B', active: true };
  const other: ChargeLease = { id: 'M', label: 'Unit 5A', active: true };
  const open = async (...leases: ChargeLease[]) => {
    render(
      <ToastProvider>
        <AddCharge leases={leases.length ? leases : [own]} />
      </ToastProvider>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Add charge' }));
    return dialog('Add charge');
  };

  it('is for once, unless somebody says that it comes each month', async () => {
    await open();
    expect(screen.getAllByRole<HTMLInputElement>('radio').map(({ checked }) => checked)).toEqual([
      ...[true, false, false],
    ]);
    expect(screen.getByRole('radiogroup', { name: 'Kind of charge' }).textContent).toBe(
      'OnceMonthlyDiscount',
    );
    await userEvent.type(box('Description'), 'Parking');
    await userEvent.type(box('Amount'), '50');
    await userEvent.click(radio('Monthly'));
    await ready();
    // What was typed already goes along.
    expect([box('Name').value, box('Each month').value]).toEqual(['Parking', '50']);
    expect([pick('Starts').value, pick('Ends').value]).toEqual(['2027-01', '']);
    await pressButton('Add charge', await dialog('Add charge'));
    await screen.findByText('Charge added');
    expect(mocks.save).toHaveBeenCalledExactlyOnceWith(null, expect.any(FormData));
    expect(sent()).toEqual({
      ...{ key: expect.stringMatching(/^[0-9a-f]{24}$/), leaseId: 'L', way: 'monthly' },
      ...{ name: 'Parking', amount: '50', from: '2027-01', until: '' },
    });
    expect(mocks.once).not.toHaveBeenCalled();
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('goes back to once with the same words', async () => {
    await open();
    await userEvent.click(radio('Monthly'));
    await userEvent.type(box('Name'), 'Storage');
    await userEvent.type(box('Each month'), '25');
    await userEvent.click(radio('Once'));
    expect([box('Description').value, box('Amount').value]).toEqual(['Storage', '25']);
    await pressButton('Add charge', await dialog('Add charge'));
    await screen.findByText('Charge added');
    expect(sent(mocks.once)).toMatchObject({ description: 'Storage', amount: '25', way: 'once' });
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('takes something off for one month, or for as many as it is', async () => {
    await open();
    await userEvent.click(radio('Discount'));
    const form = await dialog('Add discount');
    await ready();
    expect([pick('Starts').value, pick('Ends').value]).toEqual(['2027-01', '2027-01']);
    expect(options('Starts').slice(0, 4)).toEqual([
      ...['start Lease start', '2026-12 Dec 1', '2027-01 Jan 1, 2027', '2027-02 Feb 1, 2027'],
    ]);
    // It can't end before it starts.
    expect(options('Ends').slice(0, 3)).toEqual([
      ...['No end', '2027-01 Jan 31, 2027', '2027-02 Feb 28, 2027'],
    ]);
    await userEvent.selectOptions(pick('Starts'), 'Mar 1, 2027');
    expect(pick('Ends').value).toBe('2027-03');
    await userEvent.selectOptions(pick('Ends'), 'Apr 30, 2027');
    await userEvent.selectOptions(pick('Starts'), 'May 1, 2027');
    expect(pick('Ends').value).toBe('2027-05');
    await userEvent.selectOptions(pick('Starts'), 'Lease start');
    expect(pick('Ends').value).toBe('2027-04');
    expect(options('Ends')[1]).toBe('2026-11 Nov 30');
    await userEvent.type(box('Name'), 'Goodwill');
    await userEvent.type(box('Off each month'), '100');
    await pressButton('Add discount', form);
    await screen.findByText('Discount added');
    expect(sent()).toMatchObject({
      ...{ way: 'discount', name: 'Goodwill', amount: '100', from: 'start', until: '2027-04' },
    });
  });

  it('asks before it changes what is owed, and again once it is something else', async () => {
    const owed = { before: 185_000, after: 175_000 };
    mocks.save.mockResolvedValueOnce({ owed }).mockResolvedValueOnce({ owed });
    await open();
    await userEvent.click(radio('Discount'));
    await ready();
    await userEvent.type(box('Name'), 'Goodwill');
    await userEvent.type(box('Off each month'), '100');
    const form = await dialog('Add discount');
    await pressButton('Add discount', form);
    const question = await within(form).findByText('Owed today: $1,850 → $1,750');
    expect(sent()).not.toHaveProperty('confirmed');
    await waitFor(() => expect(document.activeElement?.contains(question)).toBe(true));
    // Another amount is another question.
    await type(box('Off each month'), '50');
    expect(within(form).queryByText(/^Owed today/)).toBeNull();
    expect(within(form).queryByRole('button', { name: 'Confirm' })).toBeNull();
    await pressButton('Add discount', form);
    await within(form).findByText(/^Owed today/);
    expect(sent()).not.toHaveProperty('confirmed');
    await pressButton('Confirm', form);
    await screen.findByText('Discount added');
    expect(sent()).toMatchObject({ amount: '50', confirmed: 'yes' });
    expect(mocks.save).toHaveBeenCalledTimes(3);
  });

  it('stays open with what is wrong', async () => {
    const problems = { amount: 'Enter an amount, like 50.00.', until: 'This is before it starts.' };
    mocks.save.mockResolvedValueOnce({ problems });
    await open();
    await userEvent.click(radio('Monthly'));
    await ready();
    const form = await dialog('Add charge');
    await pressButton('Add charge', form);
    await within(form).findByText(problems.amount);
    expect(within(form).getByText(problems.until)).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(box('Each month')));
    expect(mocks.refresh).not.toHaveBeenCalled();
    mocks.save.mockResolvedValueOnce({ problems: {}, message: 'This has changed since.' });
    await pressButton('Add charge', form);
    await within(form).findByText('This has changed since.');
  });

  it('has the months of the lease that is chosen', async () => {
    const first = Promise.withResolvers<ReturnType<typeof choices>>();
    mocks.choices.mockReturnValueOnce(first.promise);
    await open(own, other);
    await userEvent.click(radio('Monthly'));
    // Nobody has said yet which one it is.
    expect(mocks.choices).not.toHaveBeenCalled();
    expect(options('Starts')).toEqual(['', 'start Lease start']);
    await userEvent.selectOptions(pick('Lease'), 'Unit 4B');
    expect(mocks.choices).toHaveBeenLastCalledWith('L');
    expect(options('Starts')[0]).toBe('Loading…');
    await userEvent.selectOptions(pick('Lease'), 'Unit 5A');
    expect(mocks.choices).toHaveBeenLastCalledWith('M');
    await ready();
    expect(pick('Starts').value).toBe('2027-01');
    // An answer for the other lease that comes late changes nothing.
    await act(async () => first.resolve({ ...choices(), months: [], usual: null }));
    expect(pick('Starts').value).toBe('2027-01');
    // These are not the months of the first one.
    mocks.choices.mockReturnValueOnce(new Promise(() => {}));
    await userEvent.selectOptions(pick('Lease'), 'Unit 4B');
    expect(options('Starts')).toEqual(['Loading…', 'start Lease start']);
  });

  it('says so when the months can’t be loaded', async () => {
    mocks.choices.mockRejectedValueOnce(new Error('offline'));
    await open();
    await userEvent.click(radio('Monthly'));
    await screen.findByText('The months could not be loaded. Try again.');
    expect(pick('Starts').value).toBe('');
  });

  it('is for once where the lease is over', async () => {
    await open({ ...own, active: false });
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(mocks.choices).not.toHaveBeenCalled();
    expect(box('Description')).toBeTruthy();
    cleanup();
    // Among several, that depends on which it is.
    await open(own, { ...other, active: false });
    await userEvent.click(radio('Monthly'));
    expect(box('Name')).toBeTruthy();
    await userEvent.selectOptions(pick('Lease'), 'Unit 5A');
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(box('Description')).toBeTruthy();
  });

  it('says that a lease that is out to be signed has to be sent again', async () => {
    const again = 'It has to be sent again to be signed.';
    mocks.choices.mockResolvedValue(choices(true));
    await open();
    expect(screen.queryByText(again)).toBeNull();
    await userEvent.click(radio('Monthly'));
    expect(await screen.findByText(again)).toBeTruthy();
    cleanup();
    mocks.choices.mockResolvedValue(choices());
    await open();
    await userEvent.click(radio('Monthly'));
    await ready();
    expect(screen.queryByText(again)).toBeNull();
  });
});

describe('what a lease charges each month', () => {
  const show = (...extras: RentExtra[]) => {
    const terms = lease(...extras);
    render(
      <ToastProvider>
        <MonthlyCharges
          leaseId="L"
          rentCents={terms.monthlyRentCents}
          extras={extraViews(terms, charged(terms), now)}
        />
      </ToastProvider>,
    );
    return within(screen.getByRole('region', { name: 'Monthly charges' }));
  };
  const rows = (card: ReturnType<typeof show>) =>
    card.getAllByRole('listitem').map((row) =>
      [...row.children]
        .slice(0, 2)
        .map(({ textContent }) => textContent)
        .join(' '),
    );
  const choose = async (name: string, what: 'Edit' | 'Remove') => {
    await userEvent.click(screen.getByRole('button', { name: `More about ${name}` }));
    await userEvent.click(screen.getByRole('button', { name: what }));
  };

  it('is the rent, what comes with it today, and what comes to it later', () => {
    const garage = { ...parking, id: 'garage', name: 'Garage', from: '2027-02', until: '2027-04' };
    expect(rows(show(garage, off, parking))).toEqual([
      'Rent $1,850.00',
      'Parking $50.00',
      'Move-in specialUntil Dec 31, 2026 −$100.00',
      'Total $1,800.00',
      'GarageFrom Feb 1, 2027 until Apr 30, 2027 $50.00',
    ]);
    expect(screen.queryByText('Ended')).toBeNull();
  });

  it('has no total as long as it is only the rent', () => {
    const over = { ...off, from: '2026-11', until: '2026-11' };
    const card = show({ ...parking, from: '2027-01' }, over);
    expect(rows(card)).toEqual([
      'Rent $1,850.00',
      'ParkingFrom Jan 1, 2027 $50.00',
      // Folded away.
      'Move-in specialUntil Nov 30, 2026 −$100.00',
    ]);
    const fold = screen.getByText('Ended').closest('details')!;
    expect(fold.open).toBe(false);
    expect(within(fold).getByText('Move-in special')).toBeTruthy();
    expect(fold.querySelector('summary')!.textContent).toBe('Ended1');
  });

  it('never comes to less than nothing', () => {
    expect(rows(show({ ...off, cents: -200_000 }))[2]).toBe('Total $0.00');
  });

  it('is put right, and says since when another amount counts', async () => {
    show(parking);
    await choose('Parking', 'Edit');
    const form = await dialog('Edit charge');
    await ready();
    expect(radio('Monthly').checked).toBe(true);
    expect(screen.queryByRole('radio', { name: 'Once' })).toBeNull();
    expect([box('Name').value, box('Each month').value]).toEqual(['Parking', '50.00']);
    expect([pick('Starts').value, pick('Ends').value]).toEqual(['start', '']);
    // Another name isn't since a day.
    await type(box('Name'), 'Garage');
    expect(within(form).queryByLabelText('Counts from')).toBeNull();
    await type(box('Each month'), '60');
    expect(pick('Counts from').value).toBe('2027-01');
    expect(options('Counts from').slice(0, 3)).toEqual([
      ...['start The start', '2026-12 Dec 1', '2027-01 Jan 1, 2027'],
    ]);
    await pressButton('Save', form);
    await screen.findByText('Charge saved');
    expect(mocks.save).toHaveBeenCalledExactlyOnceWith('parking', expect.any(FormData));
    expect(sent()).toEqual({
      ...{ leaseId: 'L', was: extraStamp(parking), way: 'monthly', name: 'Garage' },
      ...{ amount: '60', from: 'start', until: '', since: '2027-01' },
    });
  });

  it('can count from the start, and ends when somebody says so', async () => {
    show(parking);
    await choose('Parking', 'Edit');
    await dialog('Edit charge');
    await ready();
    await type(box('Each month'), '60');
    await userEvent.selectOptions(pick('Counts from'), 'The start');
    // Only months that it is for can be chosen.
    await userEvent.selectOptions(pick('Ends'), 'Feb 28, 2027');
    expect(options('Counts from').at(-1)).toBe('2027-02 Feb 1, 2027');
    await pressButton('Save', await dialog('Edit charge'));
    await screen.findByText('Charge saved');
    expect(sent()).toMatchObject({ since: 'start', until: '2027-02' });
  });

  it('asks before what is owed changes by that', async () => {
    const owed = { before: 380_000, after: 382_000 };
    mocks.save.mockResolvedValueOnce({ owed }).mockResolvedValueOnce({ owed });
    show(parking);
    await choose('Parking', 'Edit');
    const form = await dialog('Edit charge');
    await ready();
    await type(box('Each month'), '60');
    await userEvent.selectOptions(pick('Counts from'), 'The start');
    await pressButton('Save', form);
    await within(form).findByText('Owed today: $3,800 → $3,820');
    // Another amount is another question.
    await type(box('Each month'), '70');
    expect(within(form).queryByText(/^Owed today/)).toBeNull();
    await pressButton('Save', form);
    await within(form).findByText(/^Owed today/);
    expect(sent()).not.toHaveProperty('confirmed');
    await pressButton('Confirm', form);
    await screen.findByText('Charge saved');
    expect(sent()).toMatchObject({ amount: '70', since: 'start', confirmed: 'yes' });
  });

  it('asks since when only for what somebody was charged with', async () => {
    show({ ...parking, from: '2027-02' });
    await choose('Parking', 'Edit');
    await dialog('Edit charge');
    await ready();
    expect(pick('Starts').value).toBe('2027-02');
    await type(box('Each month'), '60');
    expect(screen.queryByLabelText('Counts from')).toBeNull();
    await pressButton('Save', await dialog('Edit charge'));
    await screen.findByText('Charge saved');
    expect(sent()).not.toHaveProperty('since');
  });

  it('becomes a discount', async () => {
    show(parking);
    await choose('Parking', 'Edit');
    await ready();
    await userEvent.click(radio('Discount'));
    const form = await dialog('Edit discount');
    expect(box('Off each month').value).toBe('50.00');
    expect(pick('Counts from').value).toBe('2027-01');
    // It had no end, and nobody has said that it has one now.
    expect(pick('Ends').value).toBe('');
    await pressButton('Save', form);
    await screen.findByText('Discount saved');
    expect(sent()).toMatchObject({ way: 'discount', amount: '50.00' });
  });

  it('changes nothing for all along just because the months weren’t there yet', async () => {
    mocks.choices.mockReturnValue(new Promise(() => {}));
    show(parking);
    await choose('Parking', 'Edit');
    await dialog('Edit charge');
    await type(box('Each month'), '60');
    expect(options('Counts from')).toEqual(['Loading…', 'start The start']);
    await pressButton('Save', await dialog('Edit charge'));
    await screen.findByText('Charge saved');
    expect(sent()).toMatchObject({ since: '', from: 'start' });
  });

  it('is removed from the next month on, once that is known', async () => {
    const months = Promise.withResolvers<ReturnType<typeof choices>>();
    mocks.choices.mockReturnValueOnce(months.promise);
    show(parking);
    await choose('Parking', 'Remove');
    const form = await dialog('Remove this charge?');
    expect(within(form).getByText('Parking $50.00 a month')).toBeTruthy();
    const button = within(form).getByRole<HTMLButtonElement>('button', { name: 'Remove' });
    expect(button.disabled).toBe(true);
    months.resolve(choices());
    await waitFor(() => expect(pick('From').value).toBe('2027-01'));
    expect(button.disabled).toBe(false);
    await userEvent.click(button);
    await screen.findByText('Parking removed');
    expect(mocks.remove).toHaveBeenCalledExactlyOnceWith('parking', expect.any(FormData));
    expect(sent(mocks.remove)).toEqual({
      ...{ leaseId: 'L', was: extraStamp(parking), since: '2027-01' },
    });
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('asks before what is owed changes once it is gone', async () => {
    mocks.remove.mockResolvedValueOnce({ owed: { before: 190_000, after: 185_000 } });
    show(parking);
    await choose('Parking', 'Remove');
    const form = await dialog('Remove this charge?');
    await waitFor(() => expect(pick('From').value).not.toBe(''));
    await userEvent.selectOptions(pick('From'), 'The start');
    await pressButton('Remove', form);
    await within(form).findByText('Owed today: $1,900 → $1,850');
    // From another month on, that is another question.
    await userEvent.selectOptions(pick('From'), 'Dec 1');
    expect(within(form).queryByText(/^Owed today/)).toBeNull();
    mocks.remove.mockResolvedValueOnce({ owed: { before: 190_000, after: 185_000 } });
    await pressButton('Remove', form);
    await within(form).findByText('Owed today: $1,900 → $1,850');
    await pressButton('Confirm', form);
    await screen.findByText('Parking removed');
    expect(sent(mocks.remove)).toMatchObject({ since: '2026-12', confirmed: 'yes' });
  });

  it('is there or not where it is for one month', async () => {
    mocks.choices.mockReturnValue(new Promise(() => {}));
    show(off);
    await choose('Move-in special', 'Remove');
    const form = await dialog('Remove this discount?');
    expect(within(form).getByText('Move-in special −$100.00 a month')).toBeTruthy();
    expect(within(form).queryByRole('combobox')).toBeNull();
    await pressButton('Remove', form);
    await screen.findByText('Move-in special removed');
    expect(sent(mocks.remove)).toEqual({ leaseId: 'L', was: extraStamp(off) });
  });

  it('stays where that goes wrong', async () => {
    mocks.remove.mockResolvedValueOnce({
      ...{ problems: {}, message: 'This has changed since. Reload the page.' },
    });
    show(off);
    await choose('Move-in special', 'Remove');
    const form = await dialog('Remove this discount?');
    await pressButton('Remove', form);
    await within(form).findByText('This has changed since. Reload the page.');
    mocks.remove.mockRejectedValueOnce(new Error('offline'));
    await pressButton('Remove', form);
    await within(form).findByText('The change could not be saved. Try again.');
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
});

describe('rent on the ledger', () => {
  const rowsOf = (charges: LedgerCharge[], ...extras: RentExtra[]) =>
    toLedgerRows(
      buildLeaseStatement({ lease: lease(...extras), charges, payments: [], asOf: now }).rows,
    );
  const show = (rows: ReturnType<typeof rowsOf>) =>
    render(
      <ToastProvider>
        <RentLedgerRows
          groups={[{ id: 'L', heading: 'Unit 4B', meta: '', balanceCents: 0, active: true, rows }]}
          groupHeadings={false}
        />
      </ToastProvider>,
    );

  it('says what is in it', async () => {
    const terms = lease(parking, off);
    const rows = rowsOf(charged(terms), parking, off);
    show(rows);
    const lines = screen.getAllByRole('listitem').map((row) => row.textContent);
    expect(lines.find((line) => line?.startsWith('December rent'))).toContain(
      'Due Dec 1, 2026 · Parking $50.00 · Move-in special −$100.00',
    );
    // Rent to come has it as well.
    expect(lines.find((line) => line?.startsWith('January rent'))).toContain(
      'Due Jan 1, 2027 · Parking $50.00',
    );
    await userEvent.click(screen.getByRole('button', { name: /^Details for December rent/ }));
    const facts = within(await dialog('December rent'));
    expect(facts.getByText('Charge').nextElementSibling!.textContent).toBe(
      '$1,800.00Rent $1,850.00Parking $50.00Move-in special −$100.00',
    );
  });

  it('says nothing of it where it is only the rent, or another amount by now', async () => {
    const [november, december] = charged(lease(parking));
    const changed = { ...december, amountCents: 100_000, originalCents: december.amountCents };
    show(rowsOf([november, changed], parking));
    const lines = screen.getAllByRole('listitem').map((row) => row.textContent);
    expect(lines.find((line) => line?.startsWith('December rent'))).not.toContain('Parking');
    expect(lines.find((line) => line?.startsWith('November rent'))).toContain('Parking $50.00');
    cleanup();
    show(rowsOf(charged(lease())));
    expect(screen.getAllByRole('listitem')[0].textContent).not.toContain('Rent $');
  });
});
