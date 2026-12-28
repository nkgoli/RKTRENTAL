// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  merge: vi.fn(),
  erase: vi.fn(),
  refresh: vi.fn(),
  replace: vi.fn(),
}));
vi.mock('@/app/(manager)/maintenance/vendors/actions', () => ({
  saveVendorAction: mocks.save,
  mergeVendorAction: mocks.merge,
  deleteVendorAction: mocks.erase,
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: mocks.refresh, replace: mocks.replace }),
}));

import { VendorList } from '@/app/(manager)/maintenance/vendors/VendorList';
import { ToastProvider } from '@/components/ui';
import type { VendorRow } from '@/lib/maintenance/vendors';
import { browserParts } from '../lease-editor/fixture';
import { pressButton } from '../press';

const vendor = (name: string, over: Partial<VendorRow> = {}): VendorRow => ({
  ...{ id: name.toLowerCase(), name, trade: null, phone: null, email: null },
  ...{ repairs: 0, open: 0, done: 0 },
  ...over,
});
const north = vendor('North', {
  ...{ trade: 'Plumbing', phone: '(512) 555-0100', email: 'north@example.test' },
  ...{ repairs: 4, open: 1, done: 2 },
});
const page = (vendors: VendorRow[], adding = false) => (
  <ToastProvider>
    <VendorList vendors={vendors} adding={adding} />
  </ToastProvider>
);
const row = (name: string) => screen.getByRole('row', { name: new RegExp(`^\\W*${name}`) });
const cells = (name: string) =>
  [...row(name).querySelectorAll('td')].slice(0, 2).map(({ textContent }) => textContent);
const dialog = () => screen.getByRole<HTMLDialogElement>('dialog');
const field = (name: string | RegExp) =>
  within(dialog()).getByRole<HTMLInputElement>('textbox', { name });
const typed = (form: FormData) => Object.fromEntries(form.entries());
const act = async (name: string, what: string) => {
  await userEvent.click(screen.getByLabelText(`Actions for ${name}`));
  await userEvent.click(within(row(name)).getByText(what));
};
const said = async (text: string) =>
  expect((await screen.findByText(text)).closest('.toast')).toBeTruthy();
/** Where the focus is once the row of a vendor is about to go. */
const onList = () =>
  waitFor(() => expect(document.activeElement?.matches('[data-vendors]')).toBe(true));

beforeEach(() => {
  browserParts();
  vi.resetAllMocks();
});
afterEach(cleanup);

describe('the vendors', () => {
  it('show how to reach them and how much there is to do', () => {
    render(page([north, vendor('Oak', { repairs: 1 }), vendor('Pine', { repairs: 3, done: 3 })]));
    expect(row('North').querySelector('th small')!.textContent).toBe('Plumbing');
    expect(
      within(row('North'))
        .getAllByRole('link')
        .map((link) => [link.textContent, link.getAttribute('href')]),
    ).toEqual([
      ['(512) 555-0100', 'tel:5125550100'],
      ['north@example.test', 'mailto:north@example.test'],
    ]);
    expect(cells('North')).toEqual(['(512) 555-0100 · north@example.test', '1 open · 2 done']);
    // A repair that was cancelled is no work.
    expect(cells('Oak')).toEqual(['None', 'None']);
    expect(cells('Pine')).toEqual(['None', '3 done']);
    expect(screen.queryByRole('searchbox')).toBeNull();
  });

  it('are found by anything known about them, once there are many', async () => {
    const eight = Array.from({ length: 8 }, (_, n) => vendor(`Vendor ${n}`));
    const { rerender } = render(page([...eight, north]));
    const search = screen.getByRole('searchbox', { name: 'Search vendors' });
    const names = () =>
      [...document.querySelectorAll('tbody strong')].map(({ textContent }) => textContent);
    expect(names()).toHaveLength(9);
    for (const words of ['NOR plumb', '555-0100', 'north@example']) {
      await userEvent.clear(search);
      await userEvent.type(search, words);
      expect(names()).toEqual(['North']);
    }
    await userEvent.type(search, ' xyz');
    expect(names()).toEqual([]);
    expect(screen.getByRole('heading', { name: 'No matches' })).toBeTruthy();
    // With few there is no search, and nothing it could hide.
    rerender(page(eight));
    expect(names()).toHaveLength(8);
  });

  it('start with adding one', async () => {
    const { rerender } = render(page([]));
    expect(screen.getByRole('heading', { name: 'No vendors yet' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Add vendor' }).getAttribute('href')).toBe(
      '/maintenance/vendors?add=1',
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    // That way leads to the same page, which then opens the form, every time.
    rerender(page([], true));
    expect(dialog().querySelector('h2')!.textContent).toBe('Add vendor');
    await pressButton('Cancel', dialog());
    expect(screen.queryByRole('dialog')).toBeNull();
    rerender(page([]));
    rerender(page([], true));
    expect(dialog()).toBeTruthy();
  });

  it('are added with what is known, and the caret goes where something is wrong', async () => {
    render(page([north], true));
    mocks.save.mockResolvedValueOnce({ problems: { name: 'North is on the list already.' } });
    await userEvent.type(field('Name'), 'north');
    await userEvent.type(field(/^Trade/), 'Pipes');
    await userEvent.type(field(/^Phone/), '512 555 0147');
    await pressButton('Add vendor', dialog());
    expect(await within(dialog()).findByText('North is on the list already.')).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(field('Name')));
    mocks.save.mockResolvedValueOnce({ saved: true });
    await userEvent.type(field('Name'), ' East');
    await pressButton('Add vendor', dialog());
    await said('Vendor added');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mocks.save).toHaveBeenCalledTimes(2);
    const [id, form] = mocks.save.mock.calls[1] as [string | null, FormData];
    expect(id).toBeNull();
    expect(typed(form)).toEqual({
      ...{ name: 'north East', trade: 'Pipes', phone: '512 555 0147', email: '' },
    });
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });
});

describe('a vendor', () => {
  it('can be put right in every part', async () => {
    mocks.save.mockResolvedValueOnce({ saved: true });
    render(page([north]));
    await act('North', 'Edit');
    expect(dialog().querySelector('h2')!.textContent).toBe('Edit vendor');
    expect(['Name', /^Trade/, /^Phone/, /^Email/].map((name) => field(name).value)).toEqual([
      ...['North', 'Plumbing', '(512) 555-0100', 'north@example.test'],
    ]);
    await userEvent.clear(field(/^Trade/));
    await userEvent.type(field('Name'), ' & Sons');
    await pressButton('Save', dialog());
    await said('Vendor saved');
    const [id, form] = mocks.save.mock.calls[0] as [string | null, FormData];
    expect(id).toBe('north');
    expect(typed(form)).toEqual({
      ...{ name: 'North & Sons', trade: '' },
      ...{ phone: '(512) 555-0100', email: 'north@example.test' },
    });
    expect(document.activeElement).toBe(screen.getByLabelText('Actions for North'));
  });

  it('who is there twice is made one', async () => {
    render(page([north, vendor('Oak'), vendor('Pine')]));
    await act('North', 'Merge');
    expect(dialog().querySelector('h2')!.textContent).toBe('Merge North');
    expect(dialog().querySelector('.dialog-description')!.textContent).toBe(
      '4 repairs will go to the other vendor. This can’t be undone.',
    );
    const into = within(dialog()).getByRole<HTMLSelectElement>('combobox', { name: 'Into' });
    expect([...into.options].map(({ text, disabled }) => [text, disabled])).toEqual([
      ['Choose a vendor', true],
      ['Oak', false],
      ['Pine', false],
    ]);
    mocks.merge.mockResolvedValueOnce({ problems: { into: 'Choose a vendor.' } });
    await pressButton('Merge', dialog());
    await within(dialog()).findByText('Choose a vendor.');
    await userEvent.selectOptions(into, 'Pine');
    mocks.merge.mockResolvedValueOnce({ problems: {}, message: 'This vendor was removed.' });
    await pressButton('Merge', dialog());
    await within(dialog()).findByText('This vendor was removed.');
    mocks.merge.mockResolvedValueOnce({ saved: true });
    await pressButton('Merge', dialog());
    await said('North merged into Pine');
    await onList();
    const [id, form] = mocks.merge.mock.calls[2] as [string, FormData];
    expect([id, typed(form)]).toEqual(['north', { into: 'pine' }]);
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it('leaves the list after a question that says what stays', async () => {
    render(page([north, vendor('Oak', { repairs: 1, open: 1 }), vendor('Pine')]));
    const asks = () => [
      dialog().querySelector('h2')!.textContent,
      dialog().querySelector('.dialog-description')!.textContent,
    ];
    await act('Pine', 'Delete');
    expect(asks()).toEqual(['Delete Pine?', 'This can’t be undone.']);
    await pressButton('Cancel', dialog());
    expect(document.activeElement).toBe(screen.getByLabelText('Actions for Pine'));
    await act('Oak', 'Delete');
    expect(asks()).toEqual(['Delete Oak?', 'The name stays on 1 repair.']);
    await pressButton('Cancel', dialog());
    await act('North', 'Delete');
    expect(asks()).toEqual(['Delete North?', 'The name stays on 4 repairs.']);
    mocks.erase.mockResolvedValueOnce({ message: 'This vendor was removed.' });
    await pressButton('Delete vendor', dialog());
    await within(dialog()).findByText('This vendor was removed.');
    mocks.erase.mockResolvedValueOnce({});
    await pressButton('Delete vendor', dialog());
    await said('North deleted');
    await onList();
    expect(mocks.erase.mock.calls).toEqual([['north'], ['north']]);
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it('who is the only one can’t be made one with another', async () => {
    render(page([north]));
    await userEvent.click(screen.getByLabelText('Actions for North'));
    expect(
      [...row('North').querySelectorAll('.row-menu-panel > *')].map(
        ({ textContent }) => textContent,
      ),
    ).toEqual(['Edit', 'Delete']);
  });
});
