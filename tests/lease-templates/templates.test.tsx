// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mocks = vi.hoisted(() => ({
  load: vi.fn(),
  ready: vi.fn(),
  choose: vi.fn(),
  create: vi.fn(),
  remove: vi.fn(),
  archive: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock('@/app/(manager)/leases/templates/actions', () => ({
  loadTemplatesAction: mocks.load,
  readyTemplateAction: mocks.ready,
  chooseTemplatesAction: mocks.choose,
  createTemplateAction: mocks.create,
  deleteLeaseTemplateAction: mocks.remove,
  archiveTemplateAction: mocks.archive,
}));

import { nearOf, saysUsers, usersOf } from '@/components/templates/Properties';
import { TILES } from '@/components/templates/StateMap';
import { TemplatesView } from '@/components/templates/TemplatesView';
import { ToastProvider } from '@/components/ui';
import type {
  TemplateList,
  TemplateProperty,
  TemplateSummary,
} from '@/lib/lease-create/template-service';
import { STATE_CODES } from '@/lib/lease-create/us-states';
import { browserParts } from '../lease-editor/fixture';
import { content, homes } from './fixture';

const summary = (patch: Partial<TemplateSummary>): TemplateSummary => ({
  ...content(),
  id: 't1',
  version: 3,
  usageCount: 2,
  hasDraft: false,
  updatedAt: '2026-12-01T00:00:00.000Z',
  homes: 4,
  ...patch,
});
const standard = summary({ id: 't0', name: 'Standard', state: null, usageCount: 0, homes: 10 });
const texas = summary({ hasDraft: true });
const spare = summary({
  id: 't2',
  name: 'Spare',
  state: null,
  version: 0,
  usageCount: 0,
  hasDraft: true,
  homes: 0,
});
const list = (patch: Partial<TemplateList> = {}): TemplateList => ({
  templates: [texas, spare, standard],
  archived: [],
  properties: homes,
  standardId: 't0',
  ...patch,
});

const assign = vi.fn();
const place = window.location;
beforeEach(() => {
  vi.resetAllMocks();
  browserParts();
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: {
      assign,
      get pathname() {
        return place.pathname;
      },
      get search() {
        return place.search;
      },
    },
  });
  window.matchMedia = vi.fn(() => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })) as unknown as typeof window.matchMedia;
  mocks.load.mockResolvedValue(list());
  mocks.choose.mockResolvedValue({ ok: true });
  mocks.archive.mockResolvedValue({ ok: true });
});
afterEach(cleanup);

const show = (address = '/leases/templates', given = list()) => {
  window.history.replaceState(null, '', address);
  return render(
    <ToastProvider>
      <TemplatesView list={given} />
    </ToastProvider>,
  );
};
const address = () => window.location.pathname + window.location.search;
const rows = () =>
  within(screen.getByRole('region', { name: 'Yours' }))
    .getAllByRole('listitem')
    .map((row) => [...row.children].map(({ textContent }) => textContent).join(' | '));
const beside = (name: string) => within(screen.getByRole('complementary', { name }));
const box = (name: RegExp | string) => screen.getByRole<HTMLInputElement>('checkbox', { name });

describe('the templates page', () => {
  it('lists the landlord’s own, the ones most homes use first', () => {
    show();
    expect(rows()).toEqual([
      'StandardAny state | 10 homes | Edit',
      'Texas leaseTexas · Unpublished changes | 4 homes | Edit',
      'SpareAny state | Not published | Edit',
    ]);
    expect(screen.getByRole('link', { name: 'Edit: Texas lease' }).getAttribute('href')).toBe(
      '/leases/templates/t1',
    );
    // The first one stands beside them, and nothing was opened yet.
    expect(beside('Standard').getByRole('link', { name: 'Use' }).getAttribute('href')).toBe(
      '/leases/new?template=t0',
    );
    expect(beside('Standard').queryByRole('button', { name: 'Close' })).toBeNull();
    expect(address()).toBe('/leases/templates');
  });

  it('opens one beside the list, and closes it again', async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole('link', { name: /^Texas lease/ }));
    expect(address()).toBe('/leases/templates?template=t1');
    expect(beside('Texas lease').getByText('Rent is', { exact: false })).toBeTruthy();
    expect(beside('Texas lease').getByText('Oak Row')).toBeTruthy();
    await user.click(screen.getByRole('link', { name: /^Spare/ }));
    // What was never published cannot be used, or given to a property.
    expect(beside('Spare').queryByRole('link', { name: 'Use' })).toBeNull();
    expect(beside('Spare').queryByRole('heading', { name: 'Properties' })).toBeNull();
    expect(beside('Spare').getByRole('link', { name: 'Edit' }).className).toContain('primary');
    await user.click(beside('Spare').getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(address()).toBe('/leases/templates'));
    expect(screen.getByRole('complementary', { name: 'Standard' })).toBeTruthy();
  });

  it('only deletes one no lease was written from', async () => {
    const user = userEvent.setup();
    show('/leases/templates?template=t1');
    const menu = (name: string) => beside(name).getByLabelText('More').closest('details')!;
    expect(
      within(menu('Texas lease')).getByRole<HTMLButtonElement>('button', { name: /Delete/ }),
    ).toMatchObject({ disabled: true, textContent: 'DeleteIn 2 leases' });

    await user.click(screen.getByRole('link', { name: /^Spare/ }));
    mocks.remove.mockResolvedValueOnce({ ok: true });
    mocks.load.mockResolvedValueOnce(list({ templates: [texas, standard] }));
    await user.click(beside('Spare').getByLabelText('More'));
    await user.click(within(menu('Spare')).getByRole('button', { name: 'Delete' }));
    const asked = screen.getByRole('dialog', { name: 'Delete Spare?' });
    expect(asked.textContent).toContain('Its versions are deleted too.');
    await user.click(within(asked).getByRole('button', { name: 'Delete' }));
    expect(mocks.remove).toHaveBeenCalledWith('t2');
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(screen.getByText('Spare deleted')).toBeTruthy();
    await waitFor(() => expect(address()).toBe('/leases/templates'));
    // The keyboard goes on in the list.
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('region', { name: 'Yours' })),
    );
  });

  it('says which properties lose their template before deleting it', async () => {
    const user = userEvent.setup();
    show('/leases/templates?template=t1', list({ templates: [summary({ usageCount: 0 })] }));
    await user.click(screen.getAllByLabelText('More').at(-1)!);
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    const asked = screen.getByRole('dialog', { name: 'Delete Texas lease?' });
    expect(asked.textContent).toContain(
      '1 property uses it and switches to another template. This can’t be undone.',
    );
    mocks.remove.mockResolvedValueOnce({ error: 'This template is in use.' });
    await user.click(within(asked).getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText('This template is in use.')).toBeTruthy();
    expect(rows()).toHaveLength(1);
  });

  it('copies one, and shows the copy', async () => {
    const user = userEvent.setup();
    show('/leases/templates?template=t1');
    const copy = summary({ id: 't3', name: 'Copy of Texas lease', homes: 0 });
    mocks.create.mockResolvedValueOnce({ id: 't3' });
    mocks.load.mockResolvedValueOnce(list({ templates: [texas, spare, standard, copy] }));
    await user.click(beside('Texas lease').getByLabelText('More'));
    await user.click(beside('Texas lease').getByRole('button', { name: 'Duplicate' }));
    expect(mocks.create).toHaveBeenCalledWith({ kind: 'copy', templateId: 't1' });
    expect(await screen.findByRole('complementary', { name: 'Copy of Texas lease' })).toBeTruthy();
    expect(address()).toBe('/leases/templates?template=t3');
    expect(rows().at(-1)).toBe('Copy of Texas leaseTexas | New | Edit');
  });

  it('starts a blank one in the editor', async () => {
    const user = userEvent.setup();
    show();
    mocks.create.mockResolvedValueOnce({ id: 'new' });
    await user.click(screen.getByRole('button', { name: 'Blank template' }));
    expect(mocks.create).toHaveBeenCalledWith({ kind: 'blank' });
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/leases/templates/new'));
    mocks.create.mockResolvedValueOnce({ error: 'Too many templates.' });
    await user.click(screen.getByRole('button', { name: 'Blank template' }));
    expect(await screen.findByText('Too many templates.')).toBeTruthy();
    expect(assign).toHaveBeenCalledOnce();
  });

  it('has a lease for every state, those with homes marked', () => {
    show();
    const states = within(screen.getByRole('region', { name: 'By state' }));
    const links = states.getAllByRole('link').slice(1);
    expect(links.map((link) => link.textContent)).toEqual([...STATE_CODES].sort());
    expect(states.getByRole('link', { name: 'NY, New York' }).getAttribute('href')).toBe(
      '/leases/templates?new=NY',
    );
    expect(states.getByRole('link', { name: 'TX, Texas, 13 homes' })).toBeTruthy();
    expect(states.getByRole('link', { name: 'CA, California, 1 home' })).toBeTruthy();
    // No two of them on the same spot of the map.
    expect(new Set(TILES.map(({ row, column }) => `${row}:${column}`)).size).toBe(51);
  });

  it('starts from the manager’s own state and offers it to their properties there', async () => {
    const user = userEvent.setup();
    show('/leases/templates?new=1');
    const panel = beside('Texas');
    expect(panel.getByText('State template')).toBeTruthy();
    expect(panel.getByText('13 homes')).toBeTruthy();
    expect(panel.getByText(/^Rules checked/)).toBeTruthy();
    expect(panel.getByRole('heading', { name: 'Security deposit' })).toBeTruthy();
    mocks.create.mockResolvedValueOnce({ id: 't4' });
    mocks.load.mockResolvedValueOnce(
      list({ templates: [texas, summary({ id: 't4', name: 'Texas lease 2', homes: 0 })] }),
    );
    await user.click(panel.getByRole('button', { name: 'Make it yours' }));
    expect(mocks.create).toHaveBeenCalledWith({ kind: 'state', state: 'TX' });
    // Its properties are there to tick at once, the ones in the state first.
    expect(await screen.findByRole('complementary', { name: 'Texas lease 2' })).toBeTruthy();
    expect(screen.getAllByRole('checkbox').map((one) => one.closest('label')!.textContent)).toEqual(
      ['All 2', 'Oak RowTexas lease', 'Elm CourtStandard', 'Bay HouseStandard'],
    );
  });

  it('uses a ready-made lease without keeping it', async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole('link', { name: 'NY, New York' }));
    expect(address()).toBe('/leases/templates?new=NY');
    mocks.ready.mockResolvedValueOnce({ id: 't9' });
    await user.click(beside('New York').getByRole('button', { name: 'Use' }));
    expect(mocks.ready).toHaveBeenCalledWith({ kind: 'state', state: 'NY' });
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/leases/new?template=t9'));

    await user.click(screen.getByRole('link', { name: 'Any state' }));
    expect(address()).toBe('/leases/templates?new=any');
    expect(beside('Any state').getByText('General template')).toBeTruthy();
    mocks.ready.mockResolvedValueOnce({ id: 't0' });
    await user.click(beside('Any state').getByRole('button', { name: 'Use' }));
    expect(mocks.ready).toHaveBeenLastCalledWith({ kind: 'general' });
  });

  it('works for a landlord who has no homes yet', () => {
    show(
      '/leases/templates?new=1',
      list({ properties: [], templates: [{ ...standard, homes: 0 }] }),
    );
    expect(screen.getByRole('complementary', { name: 'Any state' })).toBeTruthy();
    cleanup();
    show('/leases/templates', list({ properties: [], templates: [{ ...standard, homes: 0 }] }));
    expect(rows()).toEqual(['StandardAny state | 0 homes | Edit']);
    expect(beside('Standard').queryByRole('heading', { name: 'Properties' })).toBeNull();
  });

  it('loads the list again when the browser’s Back brings it back', async () => {
    show();
    mocks.load.mockResolvedValueOnce(list({ templates: [{ ...texas, name: 'Renamed' }] }));
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: false }));
    expect(mocks.load).not.toHaveBeenCalled();
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    await waitFor(() => expect(rows()[0]).toContain('Renamed'));
  });
});

describe('a template that is put away', () => {
  const without = list({ templates: [spare, standard], archived: [texas] });
  const fold = () => screen.getByText('Archived', { selector: 'summary span' }).closest('details')!;
  const away = () =>
    within(fold())
      .getAllByRole('listitem')
      .map((row) => [...row.children].map(({ textContent }) => textContent).join(' | '));
  const yours = () => screen.getByRole('region', { name: 'Yours' });
  /** Opens the menu of the one beside the list and picks from it. */
  const pick = async (user: ReturnType<typeof userEvent.setup>, name: string, entry: string) => {
    await user.click(beside(name).getByLabelText('More'));
    await user.click(beside(name).getByRole('button', { name: entry }));
  };

  it('leaves the list, and comes back with Undo', async () => {
    const user = userEvent.setup();
    show('/leases/templates?template=t1');
    expect(screen.queryByText('Archived')).toBeNull();
    mocks.load.mockResolvedValueOnce(without);
    await pick(user, 'Texas lease', 'Archive');
    expect(mocks.archive).toHaveBeenCalledExactlyOnceWith('t1', true);
    expect(await screen.findByText('Texas lease archived')).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(yours()));
    expect(address()).toBe('/leases/templates');
    expect(rows()).toEqual([
      'StandardAny state | 10 homes | Edit',
      'SpareAny state | Not published | Edit',
      'Texas leaseTexas · Unpublished changes |  | Restore',
    ]);
    expect(away()).toHaveLength(1);
    // Behind a row that says how many there are.
    expect(fold().open).toBe(false);
    expect(within(fold()).getByText('1')).toBeTruthy();
    // The next one stands beside the list.
    expect(beside('Standard').getByRole('link', { name: 'Use' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(mocks.archive).toHaveBeenLastCalledWith('t1', false);
    expect(await screen.findByText('Texas lease restored')).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('Archived')).toBeNull());
    expect(rows()[1]).toBe('Texas leaseTexas · Unpublished changes | 4 homes | Edit');
    await waitFor(() => expect(document.activeElement).toBe(yours()));
  });

  it('goes from the one beside the list, too, when nothing was opened', async () => {
    const user = userEvent.setup();
    show();
    mocks.load.mockResolvedValueOnce(
      list({ templates: [texas, spare], archived: [standard], standardId: 't1' }),
    );
    await pick(user, 'Standard', 'Archive');
    expect(mocks.archive).toHaveBeenCalledExactlyOnceWith('t0', true);
    expect(await screen.findByRole('complementary', { name: 'Texas lease' })).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(yours()));
  });

  it('is restored from its row while another one stays open', async () => {
    const user = userEvent.setup();
    show('/leases/templates?template=t2', without);
    expect(fold().open).toBe(false);
    await user.click(screen.getByText('Archived', { selector: 'summary span' }));
    const { promise, resolve } = Promise.withResolvers<{ ok: true }>();
    mocks.archive.mockReturnValueOnce(promise);
    const restore = screen.getByRole<HTMLButtonElement>('button', { name: 'Restore: Texas lease' });
    await user.click(restore);
    expect(mocks.archive).toHaveBeenCalledExactlyOnceWith('t1', false);
    // Nothing is asked for twice.
    expect(restore.disabled).toBe(true);
    resolve({ ok: true });
    expect(await screen.findByText('Texas lease restored')).toBeTruthy();
    await waitFor(() => expect(rows()).toHaveLength(3));
    expect(screen.getByRole('link', { name: 'Edit: Texas lease' })).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(yours()));
    expect(beside('Spare').getByText('Not published')).toBeTruthy();
    expect(address()).toBe('/leases/templates?template=t2');
  });

  it('can be read and brought back, not used or changed', async () => {
    const user = userEvent.setup();
    show('/leases/templates?template=t1', without);
    // Where it stands is seen, though the row was closed.
    await waitFor(() => expect(fold().open).toBe(true));
    expect(screen.getByRole('link', { current: true }).textContent).toContain('Texas lease');
    const panel = beside('Texas lease');
    expect(panel.getByText('Archived')).toBeTruthy();
    expect(panel.getByText('Rent is', { exact: false })).toBeTruthy();
    for (const name of ['Use', 'Edit']) expect(panel.queryByRole('link', { name })).toBeNull();
    expect(panel.queryByRole('heading', { name: 'Properties' })).toBeNull();
    expect(
      within(panel.getByLabelText('More').closest('details')!)
        .getAllByRole('button')
        .map(({ textContent }) => textContent),
    ).toEqual(['Duplicate', 'DeleteIn 2 leases']);

    await user.click(panel.getByRole('button', { name: 'Restore' }));
    expect(mocks.archive).toHaveBeenCalledExactlyOnceWith('t1', false);
    // It stays open, and the keyboard stays with it.
    expect(await panel.findByRole('link', { name: 'Use' })).toBeTruthy();
    expect(panel.getByText('4 homes')).toBeTruthy();
    expect(panel.getByRole('heading', { name: 'Properties' })).toBeTruthy();
    await waitFor(() =>
      expect(panel.getByRole('button', { name: 'Duplicate' })).toHaveProperty('disabled', false),
    );
    expect(screen.getByRole('complementary').contains(document.activeElement)).toBe(true);
    expect(address()).toBe('/leases/templates?template=t1');
  });

  it('is never the last one a lease can start from', async () => {
    const user = userEvent.setup();
    show('/leases/templates', list({ templates: [spare, standard] }));
    const entry = (name: string) =>
      beside(name).getByRole<HTMLButtonElement>('button', { name: /^Archive/ });
    expect(entry('Standard')).toMatchObject({
      disabled: true,
      textContent: 'ArchiveOnly one published',
    });
    await user.click(screen.getByRole('link', { name: /^Spare/ }));
    expect(entry('Spare')).toMatchObject({ disabled: false, textContent: 'Archive' });
    cleanup();
    show();
    expect(entry('Standard').disabled).toBe(false);
  });

  it('stays where it is when that didn’t work', async () => {
    const user = userEvent.setup();
    show('/leases/templates?template=t1');
    mocks.archive.mockResolvedValueOnce({ error: 'Template not found.' });
    await pick(user, 'Texas lease', 'Archive');
    expect(await screen.findByText('Template not found.')).toBeTruthy();
    expect(mocks.load).not.toHaveBeenCalled();
    mocks.archive.mockRejectedValueOnce(new Error('Connection lost'));
    await pick(user, 'Texas lease', 'Archive');
    expect(await screen.findByText('That could not be done. Try again.')).toBeTruthy();
    expect(rows()).toHaveLength(3);
    expect(address()).toBe('/leases/templates?template=t1');
    expect(screen.queryByText('Texas lease archived')).toBeNull();
  });
});

describe('the properties that use a template', () => {
  const open = async (user: ReturnType<typeof userEvent.setup>, given = list()) => {
    show('/leases/templates?template=t1', given);
    await user.click(beside('Texas lease').getByRole('button', { name: 'Change' }));
  };

  it('says who uses it', () => {
    expect(saysUsers([], 3)).toBe('None');
    expect(saysUsers(usersOf('t1', homes), 3)).toBe('Oak Row');
    expect(saysUsers(usersOf('t0', homes), 3)).toBe('Elm Court and Bay House');
    expect(saysUsers(homes, 3)).toBe('All 3');
    expect(saysUsers(homes.slice(0, 1), 1)).toBe('Oak Row');
    expect(saysUsers([...homes, ...homes], 9)).toBe('Oak Row, Elm Court and 4 more');
    expect(nearOf('CA', homes).map(({ name }) => name)).toEqual(['Bay House']);
    // One for any state is for all of them.
    expect(nearOf(null, homes)).toHaveLength(3);
  });

  it('gives it to one, and takes it back', async () => {
    const user = userEvent.setup();
    await open(user);
    expect(box(/Oak Row/).checked).toBe(true);
    expect(box('All 2')).toMatchObject({ checked: false, indeterminate: true });
    await user.click(box(/Elm Court/));
    expect(mocks.choose).toHaveBeenLastCalledWith({ p2: 't1' });
    await waitFor(() => expect(mocks.load).toHaveBeenCalledOnce());
    // Without a template of its own it goes by its state again.
    await user.click(box(/Oak Row/));
    expect(mocks.choose).toHaveBeenLastCalledWith({ p1: null });
    await user.click(beside('Texas lease').getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('gives back the template a property came with', async () => {
    const user = userEvent.setup();
    const own = homes.map((one) =>
      one.id === 'p2' ? { ...one, defaultLeaseTemplateId: 't7' } : one,
    );
    await open(user, list({ properties: own }));
    const now = own.map((one) => ({ ...one, template: { id: 't1', name: 'Texas lease' } }));
    mocks.load.mockResolvedValueOnce(list({ properties: now }));
    await user.click(box(/Elm Court/));
    await waitFor(() => expect(box('All 2').checked).toBe(true));
    await user.click(box(/Elm Court/));
    expect(mocks.choose).toHaveBeenLastCalledWith({ p2: 't7' });
  });

  it('changes all of its state at once', async () => {
    const user = userEvent.setup();
    await open(user);
    // Only the one that did not have it yet.
    await user.click(box('All 2'));
    expect(mocks.choose).toHaveBeenLastCalledWith({ p2: 't1' });
  });

  it('cannot be taken from a property that has no other', async () => {
    const user = userEvent.setup();
    const only: TemplateProperty[] = homes.map((one) => ({
      ...one,
      defaultLeaseTemplateId: null,
      template: { id: 't1', name: 'Texas lease' },
      usual: 't1',
    }));
    await open(user, list({ properties: only }));
    for (const one of screen.getAllByRole<HTMLInputElement>('checkbox'))
      expect(one).toMatchObject({ checked: true, disabled: true });
  });

  it('puts the choice back when it could not be saved', async () => {
    const user = userEvent.setup();
    await open(user);
    mocks.choose.mockRejectedValueOnce(new Error('offline'));
    await user.click(box(/Bay House/));
    expect(await screen.findByText('The properties could not be updated.')).toBeTruthy();
    await waitFor(() => expect(box(/Bay House/).checked).toBe(false));
  });

  it('can be searched once there are many', async () => {
    const user = userEvent.setup();
    const many = Array.from({ length: 9 }, (_, n) => ({
      ...homes[1],
      id: `many-${n}`,
      name: `Building ${n + 1}`,
    }));
    await open(user, list({ properties: many }));
    await user.type(screen.getByRole('searchbox', { name: 'Search properties' }), 'building 7');
    expect(screen.getAllByRole('checkbox')).toHaveLength(1);
    await user.type(screen.getByRole('searchbox', { name: 'Search properties' }), '77');
    expect(screen.getByText('Nothing found')).toBeTruthy();
  });
});
