// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mocks = vi.hoisted(() => ({ save: vi.fn(), start: vi.fn() }));
vi.mock('@/app/(manager)/leases/new/actions', () => ({
  saveLeaseDraftAction: mocks.save,
  startLeaseAction: mocks.start,
}));
vi.mock('@/app/(manager)/leases/actions', () => ({ deleteDraftLeaseAction: vi.fn() }));
vi.mock('@/app/(manager)/owners/actions', () => ({ chooseOwnerAction: vi.fn() }));
vi.mock('@/components/upload', () => ({ FileUploader: () => <div>Upload files</div> }));
vi.mock('@/lib/local-day', () => ({ localToday: () => '2034-12-01' }));

import { LeaseEditor } from '@/components/lease-editor/LeaseEditor';
import { ToastProvider } from '@/components/ui';
import type { WizardDraft } from '@/lib/lease-create/types';
import { pressButton } from '../press';
import {
  browserParts,
  editorProps,
  leaseDraft,
  pageButton,
  savedAgain,
  withTenant,
} from './fixture';

const parking = { id: 'parking', name: 'Parking', cents: 5_000, from: null, until: null };
const garage = { ...parking, id: 'garage', name: 'Garage', from: '2035-03', until: '2035-05' };
/** A year at $1,600 from January 15, 2035. */
const show = (over: Partial<WizardDraft> = {}) =>
  render(
    <ToastProvider>
      <LeaseEditor
        {...editorProps({ draft: leaseDraft({ ...withTenant, startDate: '2035-01-15', ...over }) })}
      />
    </ToastProvider>,
  );
const fold = () => screen.getByText('Monthly charges').closest('details')!;
const summary = () => fold().querySelector('summary')!.textContent;
const rows = () =>
  [...fold().querySelectorAll('li')].map((row) =>
    [...row.querySelector('button')!.children]
      .map(({ textContent }) => textContent)
      .join(' ')
      .trim(),
  );
const add = () => within(fold()).getByRole('button', { name: 'Add charge', hidden: true });
const dialog = (name: string) => screen.findByRole('dialog', { name });
/** In the dialog: the landlord has a name as well. */
const inside = () => within(screen.getByRole('dialog'));
const box = (name: string) => inside().getByRole<HTMLInputElement>('textbox', { name });
const pick = (name: string) => inside().getByRole<HTMLSelectElement>('combobox', { name });
const texts = (name: string) => [...pick(name).options].map(({ text }) => text);
/** What the lease itself says is charged. */
const paper = () =>
  [...screen.getByRole('article').querySelectorAll('tr')].map((row) =>
    [...row.children].map(({ textContent }) => textContent?.replaceAll('\u00a0', ' ')).join(' | '),
  );
const isNamed = (name: string) => paper().some((row) => row.startsWith(`${name} |`));
const saved = async () => {
  await waitFor(() => expect(mocks.save).toHaveBeenCalled(), { timeout: 3000 });
  return mocks.save.mock.lastCall![0].draft.extras;
};

beforeEach(() => {
  vi.resetAllMocks();
  browserParts();
  mocks.save.mockResolvedValue(savedAgain);
});
afterEach(cleanup);

describe('what comes with the rent of a new lease', () => {
  it('is added, is on the paper at once, and is saved', async () => {
    show();
    expect([summary(), rows()]).toEqual(['Monthly chargesNone', []]);
    await userEvent.click(add());
    const form = await dialog('Add charge');
    // It is charged each month, or taken off. What is charged once has fields of its own.
    expect(
      within(form)
        .getAllByRole<HTMLInputElement>('radio')
        .map(({ value, checked }) => [value, checked]),
    ).toEqual([
      ['monthly', true],
      ['discount', false],
    ]);
    expect(within(form).queryByRole('button', { name: 'Remove' })).toBeNull();
    expect([pick('Starts').value, pick('Ends').value]).toEqual(['start', '']);
    // The first month that isn't whole is the lease's start.
    expect(texts('Starts').slice(0, 3)).toEqual(['Lease start', 'Feb 1, 2035', 'Mar 1, 2035']);
    expect(texts('Ends').slice(0, 3)).toEqual(['No end', 'Jan 31, 2035', 'Feb 28, 2035']);
    expect(texts('Ends').at(-1)).toBe('Jan 14, 2036');
    await userEvent.type(box('Name'), 'Parking');
    await userEvent.type(box('Each month'), '50');
    await pressButton('Add charge', form);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect([summary(), rows()]).toEqual(['Monthly chargesParking', ['Parking $50']]);
    expect(paper()).toContain('Parking | 1st of each month | $50.00');
    expect(await saved()).toEqual([
      { ...parking, id: expect.stringMatching(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/) },
    ]);
  });

  it('takes a discount off the first month that is whole', async () => {
    show();
    await userEvent.click(add());
    await dialog('Add charge');
    await userEvent.type(box('Name'), 'Move-in special');
    await userEvent.type(box('Each month'), '200');
    await userEvent.click(screen.getByRole('radio', { name: 'Discount' }));
    // Nothing that was typed is lost.
    const form = await dialog('Add discount');
    expect([box('Name').value, box('Off each month').value]).toEqual(['Move-in special', '200']);
    expect([pick('Starts').value, pick('Ends').value]).toEqual(['2035-02', '2035-02']);
    await pressButton('Add discount', form);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(rows()).toEqual(['Move-in specialFrom Feb 1, 2035 until Feb 28, 2035 −$200']);
    expect(paper()).toContain('Move-in special | February 1, 2035 to February 28, 2035 | -$200.00');
  });

  it('is put right in its place, and removed', async () => {
    show({ extras: [parking, garage] });
    expect([summary(), rows()]).toEqual([
      'Monthly chargesParking, Garage',
      ['Parking $50', 'GarageFrom Mar 1, 2035 until May 31, 2035 $50'],
    ]);
    fold().open = true;
    const row = (name: string) =>
      within(fold()).getByRole('button', { name: new RegExp(`^${name}`) });
    await userEvent.click(row('Parking'));
    let form = await dialog('Edit charge');
    expect([box('Name').value, box('Each month').value]).toEqual(['Parking', '50.00']);
    await userEvent.clear(box('Each month'));
    await userEvent.type(box('Each month'), '65.5');
    // Nobody was charged with it, so there is no day from which that counts.
    expect(screen.queryByLabelText('Counts from')).toBeNull();
    await pressButton('Save', form);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(rows()[0]).toBe('Parking $65.50');
    expect(rows()).toHaveLength(2);

    await userEvent.click(row('Garage'));
    form = await dialog('Edit charge');
    expect([pick('Starts').value, pick('Ends').value]).toEqual(['2035-03', '2035-05']);
    await userEvent.click(within(form).getByRole('button', { name: 'Remove' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(rows()).toEqual(['Parking $65.50']);
    // Its line is gone, and the keyboard is still where it was.
    expect(document.activeElement).toBe(add());
    expect(isNamed('Garage')).toBe(false);
    expect(await saved()).toMatchObject([{ id: 'parking', cents: 6_550 }]);
  });

  it('stays open with what is wrong, and changes nothing', async () => {
    show({ extras: [parking] });
    await userEvent.click(add());
    const form = await dialog('Add charge');
    await pressButton('Add charge', form);
    expect(within(form).getByText('Say what it is for.')).toBeTruthy();
    expect(within(form).getByText('Enter an amount, like 50.00.')).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(box('Name')));
    await userEvent.click(within(form).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(rows()).toEqual(['Parking $50']);
  });

  it('is one step to undo', async () => {
    show({ extras: [parking] });
    fold().open = true;
    await userEvent.click(within(fold()).getByRole('button', { name: /^Parking/ }));
    await userEvent.click(
      within(await dialog('Edit charge')).getByRole('button', { name: 'Remove' }),
    );
    expect(summary()).toBe('Monthly chargesNone');
    fireEvent.click(pageButton('Undo'));
    expect(rows()).toEqual(['Parking $50']);
    expect(isNamed('Parking')).toBe(true);
    fireEvent.click(pageButton('Redo'));
    expect(isNamed('Parking')).toBe(false);
  });

  it('can be written down before the lease has dates', async () => {
    show({ startDate: '', endDate: '', extras: [garage] });
    expect(rows()).toEqual(['Garage $50']);
    await userEvent.click(add());
    const form = await dialog('Add charge');
    expect(within(form).getByText('Set the lease’s dates to choose months.')).toBeTruthy();
    expect([texts('Starts'), texts('Ends')]).toEqual([['Lease start'], ['No end']]);
    await userEvent.type(box('Name'), 'Storage');
    await userEvent.type(box('Each month'), '20');
    await pressButton('Add charge', form);
    await waitFor(() => expect(rows()).toEqual(['Garage $50', 'Storage $20']));
  });

  it('is said to be too much, or outside of the lease, once somebody tries to send it', async () => {
    const off = { ...parking, id: 'off', name: 'Loyalty', cents: -170_000 };
    show({ extras: [parking, off], lessorAddress: '' });
    const problem = 'More is taken off than the rent.';
    expect(screen.queryByText(problem)).toBeNull();
    expect(fold().open).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Send to sign' }));
    const left = screen.getByRole('region', { name: 'To finish' });
    expect(
      within(left)
        .getAllByRole('button')
        .map(({ textContent }) => textContent),
      // In the order of the page.
    ).toEqual([problem, 'Enter the landlord’s address.']);
    // It is folded away no longer, and the keyboard is there.
    expect(fold().open).toBe(true);
    expect(within(fold()).getByText(problem)).toBeTruthy();
    expect(fold().contains(document.activeElement)).toBe(true);
    expect(mocks.start).not.toHaveBeenCalled();
    cleanup();

    show({ extras: [{ ...garage, name: 'Old garage', from: null, until: '2034-05' }] });
    fireEvent.click(screen.getByRole('button', { name: 'Send to sign' }));
    expect(screen.getByRole('region', { name: 'To finish' }).textContent).toContain(
      'Old garage ends before the first month of rent.',
    );
  });
});
