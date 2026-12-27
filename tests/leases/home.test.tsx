// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HomeChoice, HomeChoices } from '@/lib/leases/home';

const mocks = vi.hoisted(() => ({
  homes: vi.fn<(leaseId: string) => Promise<HomeChoices | null>>(),
  change: vi.fn<(leaseId: string, form: FormData) => Promise<unknown>>(),
  refresh: vi.fn(),
}));
vi.mock('@/app/(manager)/leases/home-actions', () => ({
  homesToChooseAction: mocks.homes,
  changeHomeAction: mocks.change,
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));

import { ChangeHome } from '@/app/(manager)/leases/ChangeHome';
import { ToastProvider } from '@/components/ui';
import { browserParts } from '../lease-editor/fixture';
import { pressButton } from '../press';

const home = (id: string, name: string, change: Partial<HomeChoice> = {}): HomeChoice => ({
  ...{ id, name, who: 'Vacant', problem: null, swap: null },
  ...{ signed: false, sent: false, rentCents: null },
  ...change,
});
const free = home('u-3a', 'Maple Court 3A', { rentCents: 160_000 });
const kims = home('u-3b', 'Maple Court 3B', {
  who: 'Kim Lee and Dana Das',
  swap: { leaseId: 'lease-kim', people: ['Kim Lee', 'Dana Das'] },
});
const taken = home('u-7', 'Oak Row 7', {
  ...{ who: 'Sam Reed', signed: true, sent: true, rentCents: 145_000 },
  problem: 'Sam Reed has a lease here since Jan 1, 2027.',
});
const choices = (
  homes: HomeChoice[] = [free, kims, taken],
  rent: HomeChoices['rent'] = null,
): HomeChoices => {
  const [maple, oak] = [true, false].map((isMaple) =>
    homes.filter(({ name }) => name.startsWith('Maple') === isMaple),
  );
  return {
    from: 'Maple Court 4B',
    buildings: [
      { id: 'maple', name: 'Maple Court', homes: maple },
      { id: 'oak', name: 'Oak Row', homes: oak },
    ],
    rent,
  };
};

const dialog = () => screen.getByRole('dialog');
const select = () => within(dialog()).getByLabelText<HTMLSelectElement>('Home');
const pick = (id: string) => fireEvent.change(select(), { target: { value: id } });
const press = (name: string) => pressButton(name, dialog());
const has = (role: string, name?: string) =>
  within(dialog()).queryByRole(role, name ? { name } : {}) !== null;
/** What was sent the last time. */
const sent = () => {
  const [leaseId, form] = mocks.change.mock.lastCall!;
  return [leaseId, Object.fromEntries(form.entries())];
};
const open = async (given: HomeChoices | null = choices()) => {
  mocks.homes.mockResolvedValue(given);
  render(
    <ToastProvider>
      <ChangeHome leaseId="lease-1" place="Maple Court 4B" />
    </ToastProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Change home' }));
  if (given?.buildings.length)
    await waitFor(() => expect(select().options.length).toBeGreaterThan(1));
};

beforeEach(() => {
  vi.resetAllMocks();
  browserParts();
  mocks.change.mockResolvedValue({ saved: true });
});
afterEach(cleanup);

describe('changing the home of a lease', () => {
  it('names every other home by its building, and who lives there', async () => {
    await open();
    expect(screen.getByText('Change')).toBeTruthy();
    expect(mocks.homes).toHaveBeenCalledExactlyOnceWith('lease-1');
    expect(dialog().textContent).toContain('Maple Court 4BChange home');
    const groups = [...select().querySelectorAll('optgroup')].map((group) => [
      group.label,
      ...[...group.children].map(({ textContent }) => textContent),
    ]);
    expect(groups).toEqual([
      ['Maple Court', 'Maple Court 3A · Vacant', 'Maple Court 3B · Kim Lee and Dana Das'],
      ['Oak Row', 'Oak Row 7 · Sam Reed'],
    ]);
    // None is chosen, and nothing is asked before one is.
    expect([select().value, select().options[0].text]).toEqual(['', 'Choose a home']);
    expect([has('status'), has('checkbox'), has('radiogroup')]).toEqual([false, false, false]);
  });

  it('saves the home and says where the lease is now', async () => {
    await open();
    pick('u-3a');
    await press('Save');
    await screen.findByText('Moved to Maple Court 3A');
    expect(sent()).toEqual(['lease-1', { home: 'u-3a' }]);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it('says who comes to its own home when two trade places', async () => {
    await open();
    pick('u-3b');
    expect(within(dialog()).getByRole('status').textContent).toBe(
      'Kim Lee and Dana Das move to Maple Court 4B.',
    );
    await press('Swap');
    await screen.findByText('Moved to Maple Court 3B');
    expect(sent()).toEqual(['lease-1', { home: 'u-3b', swap: 'lease-kim' }]);
    cleanup();
    const alone = { leaseId: 'lease-kim', people: ['Kim Lee'] };
    await open(choices([free, { ...kims, swap: alone }]));
    pick('u-3b');
    expect(within(dialog()).getByRole('status').textContent).toBe(
      'Kim Lee moves to Maple Court 4B.',
    );
    // It is about that home only.
    pick('u-3a');
    expect([has('status'), has('button', 'Swap'), has('button', 'Save')]).toEqual([
      ...[false, false, true],
    ]);
    await press('Save');
    await screen.findByText('Moved to Maple Court 3A');
    expect(sent()[1]).toEqual({ home: 'u-3a' });
  });

  it('says at once why a home can’t be chosen, and asks nothing more about it', async () => {
    await open(choices([free, kims, taken], { cents: 185_000, isListed: true, withDeposit: true }));
    pick('u-7');
    expect(within(dialog()).getByRole('alert').textContent).toBe(taken.problem);
    expect(select().getAttribute('aria-invalid')).toBe('true');
    expect([has('checkbox'), has('radiogroup')]).toEqual([false, false]);
    expect(dialog().textContent).not.toContain('sent again');
    pick('u-3a');
    expect(has('alert')).toBe(false);
  });

  it('keeps what was refused in the dialog until another home is chosen', async () => {
    mocks.change.mockResolvedValueOnce({ problems: { home: 'Choose a home.' } });
    await open();
    pick('u-3a');
    await press('Save');
    expect((await within(dialog()).findByRole('alert')).textContent).toBe('Choose a home.');
    expect(document.activeElement).toBe(select());
    pick('u-3b');
    expect(has('alert')).toBe(false);
    const message = 'This has changed. Reload the page.';
    mocks.change.mockResolvedValueOnce({ problems: {}, message });
    await press('Swap');
    expect((await within(dialog()).findByRole('alert')).textContent).toBe(message);
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it('offers a draft the rent of the home it goes to', async () => {
    const rent = { cents: 185_000, isListed: true, withDeposit: true };
    const other = home('u-3c', 'Maple Court 3C', { rentCents: 170_000 });
    await open(choices([free, { ...kims, swap: null, rentCents: 185_000 }, other], rent));
    const box = () => within(dialog()).getByRole<HTMLInputElement>('checkbox');
    // The same rent is no question.
    pick('u-3b');
    expect(has('checkbox')).toBe(false);
    pick('u-3a');
    expect([box().labels![0].textContent, box().checked]).toEqual([
      ...['Change rent and deposit to $1,600', true],
    ]);
    // What was said of one home doesn't count for another.
    fireEvent.click(box());
    pick('u-3c');
    expect([box().labels![0].textContent, box().checked]).toEqual([
      ...['Change rent and deposit to $1,700', true],
    ]);
    pick('u-3a');
    await press('Save');
    await screen.findByText('Moved to Maple Court 3A');
    expect(sent()[1]).toEqual({ home: 'u-3a', listed: 'on' });
    cleanup();
    // One that was agreed on stays, unless somebody says otherwise.
    await open(choices([free], { cents: 190_000, isListed: false, withDeposit: false }));
    pick('u-3a');
    expect([box().labels![0].textContent, box().checked]).toEqual([
      ...['Change rent to $1,600', false],
    ]);
    await press('Save');
    await screen.findByText('Moved to Maple Court 3A');
    expect(sent()[1]).toEqual({ home: 'u-3a' });
    cleanup();
    // A lease that runs keeps its rent.
    await open(choices([free]));
    pick('u-3a');
    expect(has('checkbox')).toBe(false);
  });

  it('asks what becomes of signatures, and says when it has to be sent again', async () => {
    await open(
      choices([{ ...free, signed: true }, home('u-3c', 'Maple Court 3C', { sent: true })]),
    );
    pick('u-3c');
    expect(has('radiogroup')).toBe(false);
    expect(dialog().textContent).toContain('It has to be sent again to be signed.');
    pick('u-3a');
    expect(dialog().textContent).not.toContain('It has to be sent again to be signed.');
    mocks.change.mockResolvedValueOnce({ problems: { signatures: 'Choose one.' } });
    await press('Save');
    expect((await within(dialog()).findByRole('alert')).textContent).toBe('Choose one.');
    expect(sent()[1]).toEqual({ home: 'u-3a' });
    fireEvent.click(within(dialog()).getByLabelText('Agreed in writing'));
    await press('Save');
    await screen.findByText('Moved to Maple Court 3A');
    expect(sent()[1]).toEqual({ home: 'u-3a', signatures: 'keep' });
  });

  it('says what it does to what is owed before it is saved', async () => {
    const owed = [
      { name: 'Alex Rivera', before: 185_000, after: 0 },
      { name: 'Kim Lee', before: 0, after: -140_050 },
    ];
    mocks.change.mockResolvedValue({ owed });
    await open(choices([{ ...free, signed: true }, kims]));
    pick('u-3a');
    fireEvent.click(within(dialog()).getByLabelText('Agreed in writing'));
    await press('Save');
    const first = await within(dialog()).findByText('Owed today by Alex Rivera: $1,850 → $0');
    expect(within(dialog()).getByText('Owed today by Kim Lee: $0 → $1,400.50 credit')).toBeTruthy();
    expect(document.activeElement?.contains(first)).toBe(true);
    expect(mocks.refresh).not.toHaveBeenCalled();
    // Another answer is another question, and so is another home.
    fireEvent.click(within(dialog()).getByLabelText('Sign again'));
    expect(within(dialog()).queryByText(/Owed today/)).toBeNull();
    await press('Save');
    await within(dialog()).findByText(/Owed today by Alex/);
    expect(sent()[1]).toEqual({ home: 'u-3a', signatures: 'again' });
    pick('u-3b');
    expect(within(dialog()).queryByText(/Owed today/)).toBeNull();
    await press('Swap');
    await within(dialog()).findByText(/Owed today by Alex/);
    mocks.change.mockResolvedValue({ saved: true });
    await press('Confirm');
    await screen.findByText('Moved to Maple Court 3B');
    expect(sent()[1]).toEqual({ home: 'u-3b', swap: 'lease-kim', confirmed: 'yes' });
  });

  it('says no amount to whoever doesn’t keep the books', async () => {
    mocks.change.mockResolvedValueOnce({ owed: null });
    await open();
    pick('u-3a');
    await press('Save');
    await within(dialog()).findByText('This changes rent that was charged already.');
    expect(dialog().textContent).not.toContain('Owed');
  });

  it('says when there is no other home, and when they could not be loaded', async () => {
    await open({ from: 'Maple Court 4B', buildings: [], rent: null });
    await waitFor(() => expect(select().options[0].text).toBe('No other homes'));
    cleanup();
    const failed = 'The homes could not be loaded. Try again.';
    await open(null);
    expect((await within(dialog()).findByRole('alert')).textContent).toBe(failed);
    cleanup();
    mocks.homes.mockRejectedValue(new Error('connection lost'));
    render(
      <ToastProvider>
        <ChangeHome leaseId="lease-1" place="Maple Court 4B" />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Change home' }));
    expect((await within(dialog()).findByRole('alert')).textContent).toBe(failed);
  });
});
