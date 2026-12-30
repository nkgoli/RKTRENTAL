// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const actions = vi.hoisted(() => ({
  loadConditionAction: vi.fn(),
  startReportAction: vi.fn(),
  addRoomAction: vi.fn(),
  renameRoomAction: vi.fn(),
  moveRoomAction: vi.fn(),
  removeRoomAction: vi.fn(),
  addNoteAction: vi.fn(),
  changeNoteAction: vi.fn(),
  moveEntryAction: vi.fn(),
  removeEntryAction: vi.fn(),
  saveDayAction: vi.fn(),
  confirmReportAction: vi.fn(),
  signedOnPaperAction: vi.fn(),
  notOnPaperAction: vi.fn(),
}));
const server = vi.hoisted(() => ({ load: vi.fn(), session: vi.fn() }));
vi.mock('@/components/condition/actions', () => actions);
vi.mock('@/lib/local-day', () => ({ localToday: () => '2026-12-20' }));
vi.mock('@/lib/condition/load', () => ({ loadCondition: server.load }));
vi.mock('@/lib/auth/access', () => ({
  requireTeam: async () => server.session('MANAGER'),
  requireTenantRole: async () => server.session('TENANT'),
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('not found');
  },
  usePathname: () => '/leases/lease-1/condition',
}));

import LeaseConditionPage from '@/app/(manager)/leases/[id]/condition/page';
import TenantConditionPage from '@/app/(tenant)/condition/page';
import { Condition } from '@/components/condition/Condition';
import { MemberContext } from '@/components/shell/member';
import { PageHeaderContext } from '@/components/shell/PageHeader';
import { ToastProvider } from '@/components/ui';
import type { Member } from '@/lib/auth/areas';
import type { Confirmed, Entry, Report, Room } from '@/lib/condition/core';
import type { ConditionView } from '@/lib/condition/load';
import { pressButton } from '../press';

const entry = (id: string, over: Partial<Entry> = {}): Entry => ({
  id,
  by: 'Jordan Mills',
  side: 'LANDLORD',
  on: '2026-12-16T15:00:00.000Z',
  edited: null,
  mine: true,
  text: null,
  photo: null,
  ...over,
});
const room = (name: string, entries: Entry[] = [], before: Entry[] = []): Room => ({
  id: name.toLowerCase(),
  name,
  entries,
  before,
});
const kitchen = () =>
  room('Kitchen', [
    entry('e1', { photo: 'p1' }),
    entry('e2', { text: 'Small chip', by: 'Alex Rivera', side: 'TENANT', mine: false }),
    entry('e3', { text: 'New tap' }),
  ]);
const report = (over: Partial<Report> = {}): Report => ({
  id: 'report-1',
  version: 4,
  rooms: [room('Entry'), kitchen()],
  confirmed: { LANDLORD: null, TENANT: null },
  closed: false,
  settled: false,
  ...over,
});
const view = (over: Partial<ConditionView> = {}): ConditionView => ({
  leaseId: 'lease-1',
  at: 'MOVE_IN',
  side: 'LANDLORD',
  home: 'Maple Court 4B',
  tenants: ['Alex Rivera'],
  day: '2026-12-15',
  usual: '2026-12-15',
  report: report(),
  open: true,
  moveOut: true,
  ...over,
});
/** Shows a report; what the server says from then on is `next`. */
const show = (over: Partial<ConditionView> = {}, who: Member = { role: 'MANAGER' }) => {
  const given = view(over);
  actions.loadConditionAction.mockResolvedValue(given);
  render(
    <MemberContext.Provider value={who}>
      <ToastProvider>
        <Condition view={given} path="/leases/lease-1/condition?" />
      </ToastProvider>
    </MemberContext.Provider>,
  );
  return {
    next: (report: Report | null, more: Partial<ConditionView> = {}) =>
      actions.loadConditionAction.mockResolvedValue(view({ ...over, ...more, report })),
  };
};
const area = (name: string) => screen.getByRole('region', { name });
const words = (element: Element) => element.textContent!.replace(/\s+/g, ' ').trim();
const texts = (elements: Iterable<Element>) => [...elements].map(words);
const names = (within_: HTMLElement) =>
  within(within_)
    .queryAllByRole('button')
    .map((button) => button.getAttribute('aria-label') ?? words(button));
const dialog = (name: string) => screen.getByRole('dialog', { name });
/** The line with the day of the move. */
const top = () => words(document.querySelector('time')!.closest('p')!);
/** What the menu of a note offers. */
const menuOf = async (note: string) => {
  const trigger = screen.getByRole('button', { name: `More for “${note}”` });
  await userEvent.click(trigger);
  return trigger.parentElement!;
};
/** Presses an entry of the menu of a note. */
const choose = async (note: string, entry: string) => pressButton(entry, await menuOf(note));
const jpg = (name: string, type = 'image/jpeg', size?: number) => {
  const file = new File(['photo'], name, { type });
  if (size) Object.defineProperty(file, 'size', { value: size });
  return file;
};

beforeEach(() => {
  vi.resetAllMocks();
  window.matchMedia = vi.fn(() => ({ matches: true })) as unknown as typeof window.matchMedia;
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
    this.dispatchEvent(new Event('close'));
  };
  HTMLElement.prototype.scrollTo = vi.fn() as typeof HTMLElement.prototype.scrollTo;
  URL.createObjectURL = vi.fn(() => 'blob:photo');
  URL.revokeObjectURL = vi.fn();
  for (const action of Object.values(actions)) action.mockResolvedValue({ saved: true });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('a move-in', () => {
  it('shows each room with its photos and notes, and what can be done', () => {
    show();
    expect(texts(screen.getAllByRole('heading', { level: 2 }))).toContain('Kitchen');
    const parts = within(area('Kitchen'));
    expect(
      parts.getByRole('link', { name: 'Kitchen, move-in, photo 1' }).getAttribute('href'),
    ).toBe('/api/files/p1/preview');
    expect(texts(parts.getAllByRole('listitem')).filter((text) => text.includes(','))).toEqual([
      'Small chipAlex Rivera, Dec 16, 2026',
      // With what its menu holds.
      'New tapJordan Mills, Dec 16, 2026EditMoveRemove',
    ]);
    // Only what is their own can be changed.
    const room = ['Rename', 'Move up', 'Move down'];
    expect(names(area('Kitchen'))).toEqual([
      ...['Add a note about Kitchen', ...room, 'RemoveNot empty', 'More for “New tap”'],
    ]);
    expect(parts.getByLabelText('Add photos of Kitchen')).toBeTruthy();
    expect(names(area('Entry'))).toEqual(['Add a note about Entry', ...room, 'Remove']);
    expect(texts(screen.getByRole('navigation', { name: 'Condition' }).children)).toEqual([
      'Move-in',
      'Move-out',
    ]);
    const [first, second] = within(
      screen.getByRole('navigation', { name: 'Condition' }),
    ).getAllByRole('link');
    expect(first.getAttribute('aria-current')).toBe('page');
    expect(second.getAttribute('href')).toBe('/leases/lease-1/condition?at=move-out');
    expect(screen.getByText('Dec 15, 2026').tagName).toBe('TIME');
    const side = area('Confirmation');
    expect(texts(side.querySelectorAll('dl > div'))).toEqual([
      'LandlordNot confirmed',
      'TenantNot confirmedSigned on paper',
    ]);
    expect(within(side).getByRole('link', { name: 'PDF' }).getAttribute('href')).toBe(
      '/api/condition/report-1',
    );
  });

  it('takes a note', async () => {
    const { next } = show();
    await pressButton('Add a note about Entry');
    const box = within(area('Entry')).getByRole('textbox', { name: 'Note' });
    expect(document.activeElement).toBe(box);
    await userEvent.type(box, 'Scuffed wall');
    next(report({ rooms: [room('Entry', [entry('e4', { text: 'Scuffed wall' })]), kitchen()] }));
    await pressButton('Save', area('Entry'));
    expect(actions.addNoteAction).toHaveBeenCalledWith('entry', 'Scuffed wall');
    expect(await screen.findByRole('button', { name: 'More for “Scuffed wall”' })).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
    // Escape puts it away without asking anybody.
    await pressButton('Add a note about Entry');
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(actions.addNoteAction).toHaveBeenCalledTimes(1);
  });

  it('keeps what was typed when it is refused, and shows what others did meanwhile', async () => {
    const { next } = show();
    actions.addNoteAction.mockResolvedValue({ message: 'This is confirmed.' });
    await pressButton('Add a note about Kitchen');
    await userEvent.type(screen.getByRole('textbox', { name: 'Note' }), 'A stain');
    next(report({ rooms: [room('Hall'), kitchen()] }));
    await pressButton('Save');
    expect(await screen.findByText('This is confirmed.')).toBeTruthy();
    expect(await screen.findByRole('heading', { name: 'Hall' })).toBeTruthy();
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Note' }).value).toBe(
      'A stain',
    );
    actions.addNoteAction.mockRejectedValue(new Error('offline'));
    await pressButton('Save');
    expect(await screen.findByText('That didn’t work. Try again.')).toBeTruthy();
  });

  it('changes its rooms', async () => {
    show();
    fireEvent.click(within(area('Entry')).getByRole('button', { name: 'Rename' }));
    const name = within(area('Entry')).getByRole<HTMLInputElement>('textbox', { name: 'Name' });
    expect(name.value).toBe('Entry');
    await userEvent.clear(name);
    await userEvent.type(name, 'Hall');
    await pressButton('Save');
    expect(actions.renameRoomAction).toHaveBeenCalledWith('entry', 'Hall');
    await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());

    await pressButton('Remove', area('Entry'));
    expect(actions.removeRoomAction).toHaveBeenCalledWith('entry');
    expect(
      within(area('Kitchen')).getByRole<HTMLButtonElement>('button', { name: /^Remove ?Not empty/ })
        .disabled,
    ).toBe(true);

    await pressButton('Add room');
    await userEvent.type(screen.getByRole('textbox', { name: 'Name' }), 'Balcony');
    await pressButton('Save');
    expect(actions.addRoomAction).toHaveBeenCalledWith('report-1', 'Balcony');
    expect(await screen.findByRole('button', { name: 'Add room' })).toBeTruthy();
  });

  it('takes a photo away from the full screen, after a question', async () => {
    const { next } = show();
    await userEvent.click(screen.getByRole('link', { name: 'Kitchen, move-in, photo 1' }));
    const viewer = screen.getByRole('dialog', { name: 'Photos' });
    expect(words(viewer.querySelector('footer')!)).toBe(
      'Kitchen, move-inJordan Mills, Dec 16, 2026',
    );
    await pressButton('Remove photo', viewer);
    next(report({ rooms: [room('Entry'), room('Kitchen')] }));
    await pressButton('Remove', screen.getByRole('dialog', { name: 'Remove this photo?' }));
    expect(actions.removeEntryAction).toHaveBeenCalledWith('e1');
    await waitFor(() => expect(screen.queryByRole('link', { name: /photo 1/ })).toBeNull());
    expect(viewer.hasAttribute('open')).toBe(false);
  });
});

describe('what was added', () => {
  const changed = (over: Partial<Entry>) =>
    report({
      rooms: [
        room('Entry'),
        room('Kitchen', [entry('e1', { photo: 'p1' }), entry('e3', { text: 'New tap', ...over })]),
      ],
    });

  it('can be put right by whoever wrote it', async () => {
    const { next } = show();
    const menu = await menuOf('New tap');
    expect(names(menu.querySelector<HTMLElement>('.row-menu-panel')!)).toEqual([
      ...['Edit', 'Move', 'Remove'],
    ]);
    await pressButton('Edit', menu);
    const words = within(dialog('Edit note')).getByRole<HTMLTextAreaElement>('textbox', {
      name: 'Note',
    });
    expect([words.value, words.maxLength]).toEqual(['New tap', 1000]);
    await userEvent.clear(words);
    actions.changeNoteAction.mockResolvedValueOnce({ message: 'Write something first.' });
    await pressButton('Save', dialog('Edit note'));
    expect(actions.changeNoteAction).toHaveBeenLastCalledWith('e3', '');
    expect((await screen.findByRole('alert')).textContent).toBe('Write something first.');
    expect(words.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(words);

    await userEvent.type(words, 'Old tap');
    next(changed({ text: 'Old tap', edited: '2026-12-20T15:00:00.000Z' }));
    await pressButton('Save', dialog('Edit note'));
    expect(actions.changeNoteAction).toHaveBeenLastCalledWith('e3', 'Old tap');
    expect(await screen.findByText('Note saved')).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: 'Edit note' })).toBeNull();
    await waitFor(() =>
      expect(texts(area('Kitchen').querySelectorAll('small')).at(-1)).toBe(
        'Jordan Mills, Dec 16, 2026 · Edited Dec 20, 2026',
      ),
    );
    // Whoever goes on finds the menu where they were.
    const trigger = screen.getByRole('button', { name: 'More for “Old tap”' });
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it('can stand in another room', async () => {
    const { next } = show({ report: report({ rooms: [kitchen(), room('Entry'), room('Hall')] }) });
    await choose('New tap', 'Move');
    const move = dialog('Move note');
    const choice = within(move).getByRole<HTMLSelectElement>('combobox', { name: 'Room' });
    expect([...choice.options].map(({ text }) => text)).toEqual([
      ...['Choose a room', 'Entry', 'Hall'],
    ]);
    // Nobody has chosen one yet.
    await pressButton('Move', move);
    expect((await screen.findByRole('alert')).textContent).toBe('Choose a room.');
    expect(actions.moveEntryAction).not.toHaveBeenCalled();
    await userEvent.selectOptions(choice, 'Hall');
    next(report({ rooms: [room('Kitchen'), room('Entry'), room('Hall', [kitchen().entries[2]])] }));
    await pressButton('Move', move);
    expect(actions.moveEntryAction).toHaveBeenCalledWith('e3', 'hall');
    expect(await screen.findByText('Moved to Hall')).toBeTruthy();
    await waitFor(() => expect(names(area('Hall')).at(-1)).toBe('More for “New tap”'));
    expect(document.activeElement).toBe(area('Kitchen'));
    // The next one often belongs there, too.
    await choose('New tap', 'Move');
    expect(
      within(dialog('Move note')).getByRole<HTMLSelectElement>('combobox', { name: 'Room' }).value,
    ).toBe('');
  });

  it('goes to the room the last one went to, unless somebody says otherwise', async () => {
    const [first, second] = [entry('n1', { text: 'One' }), entry('n2', { text: 'Two' })];
    const { next } = show({
      report: report({ rooms: [room('Entry', [first, second]), room('Hall'), room('Attic')] }),
    });
    await choose('One', 'Move');
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Room' }), 'Attic');
    next(report({ rooms: [room('Entry', [second]), room('Hall'), room('Attic', [first])] }));
    await pressButton('Move', dialog('Move note'));
    await waitFor(() => expect(names(area('Attic')).at(-1)).toBe('More for “One”'));
    await choose('Two', 'Move');
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Room' }).value).toBe('attic');
  });

  it('is taken away only after a question', async () => {
    const { next } = show();
    await choose('New tap', 'Remove');
    const question = dialog('Remove this note?');
    expect(words(question)).toContain('This can’t be undone.');
    await pressButton('Cancel', question);
    expect(actions.removeEntryAction).not.toHaveBeenCalled();
    await choose('New tap', 'Remove');
    actions.removeEntryAction.mockResolvedValueOnce({ message: 'This is confirmed.' });
    await pressButton('Remove', dialog('Remove this note?'));
    expect(await within(dialog('Remove this note?')).findByText('This is confirmed.')).toBeTruthy();
    next(report({ rooms: [room('Entry'), room('Kitchen', [entry('e1', { photo: 'p1' })])] }));
    await pressButton('Remove', dialog('Remove this note?'));
    expect(actions.removeEntryAction).toHaveBeenCalledWith('e3');
    await waitFor(() => expect(screen.queryByText('New tap')).toBeNull());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(area('Kitchen'));
  });

  it('stays where it is while there is only one room', async () => {
    show({ report: report({ rooms: [kitchen()] }) });
    const menu = await menuOf('New tap');
    expect(names(menu.querySelector<HTMLElement>('.row-menu-panel')!)).toEqual(['Edit', 'Remove']);
    expect(
      within(area('Kitchen')).getByRole<HTMLButtonElement>('button', { name: 'Move up' }).disabled,
    ).toBe(true);
    await userEvent.click(screen.getByRole('link', { name: 'Kitchen, move-in, photo 1' }));
    expect(within(dialog('Photos')).getByRole('button', { name: 'Remove photo' })).toBeTruthy();
    expect(within(dialog('Photos')).queryByRole('button', { name: 'Move' })).toBeNull();
  });
});

describe('photos on the full screen', () => {
  const [one, two, three] = ['p1', 'p2', 'p3'].map((photo) => entry(photo, { photo }));
  /** Which one is shown: the strip was last moved there. */
  const shown = () => words(dialog('Photos').querySelector('footer')!).split(', ')[0];
  const place = () => words(dialog('Photos').querySelector('header')!).split(/ ?(?=[A-Z])/)[0];

  it('go into the room they show, one after the other', async () => {
    const { next } = show({
      report: report({ rooms: [room('Entry', [one, two, three]), room('Hall'), room('Attic')] }),
    });
    await userEvent.click(screen.getByRole('link', { name: 'Entry, move-in, photo 2' }));
    await waitFor(() => expect(place()).toBe('2 / 3'));
    await pressButton('Move', dialog('Photos'));
    const choice = () =>
      within(dialog('Move photo')).getByRole<HTMLSelectElement>('combobox', { name: 'Room' });
    expect(choice().value).toBe('');
    await userEvent.selectOptions(choice(), 'Hall');
    next(report({ rooms: [room('Entry', [one, three]), room('Hall', [two]), room('Attic')] }));
    await pressButton('Move', dialog('Move photo'));
    expect(actions.moveEntryAction).toHaveBeenCalledWith('p2', 'hall');
    // The next one of the same room, and the same place proposed for it.
    await waitFor(() => expect(within(area('Hall')).getByRole('link')).toBeTruthy());
    await waitFor(() => expect([shown(), place()]).toEqual(['Entry', '2 / 3']));
    expect(screen.queryByRole('dialog', { name: 'Move photo' })).toBeNull();
    await pressButton('Move', dialog('Photos'));
    expect(choice().value).toBe('hall');
    next(report({ rooms: [room('Entry', [one]), room('Hall', [two, three]), room('Attic')] }));
    await pressButton('Move', dialog('Move photo'));
    expect(actions.moveEntryAction).toHaveBeenLastCalledWith('p3', 'hall');
    // Behind the last one it goes back to the one before.
    await waitFor(() => expect([shown(), place()]).toEqual(['Entry', '1 / 3']));
    await pressButton('Move', dialog('Photos'));
    await userEvent.selectOptions(choice(), 'Attic');
    next(report({ rooms: [room('Entry'), room('Hall', [two, three]), room('Attic', [one])] }));
    await pressButton('Move', dialog('Move photo'));
    // It was the only one left there: it is shown where it is now.
    await waitFor(() => expect([shown(), place()]).toEqual(['Attic', '3 / 3']));
  });

  it('are only looked at where somebody else took them', async () => {
    const theirs = entry('p9', { photo: 'p9', by: 'Alex Rivera', side: 'TENANT', mine: false });
    show({ report: report({ rooms: [room('Entry', [theirs, one]), room('Hall')] }) });
    const tools = () =>
      names(dialog('Photos')).filter((name) => ['Move', 'Remove photo'].includes(name));
    await userEvent.click(screen.getByRole('link', { name: 'Entry, move-in, photo 1' }));
    await waitFor(() => expect(place()).toBe('1 / 2'));
    expect(tools()).toEqual([]);
    await pressButton('Next photo', dialog('Photos'));
    await waitFor(() => expect(place()).toBe('2 / 2'));
    expect(tools()).toEqual(['Move', 'Remove photo']);
  });

  it('go on from the one that was opened, however slow the screen is', async () => {
    const frames = new Map<number, FrameRequestCallback>();
    let count = 0;
    vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => {
      frames.set((count += 1), run);
      return count;
    });
    vi.stubGlobal('cancelAnimationFrame', (frame: number) => frames.delete(frame));
    const draw = () => {
      const all = [...frames.values()];
      frames.clear();
      act(() => all.forEach((run) => run(0)));
    };
    show({ report: report({ rooms: [room('Entry', [one, two, three])] }) });
    await userEvent.click(screen.getByRole('link', { name: 'Entry, move-in, photo 2' }));
    expect(place()).toBe('2 / 3');
    await pressButton('Next photo', dialog('Photos'));
    expect(place()).toBe('3 / 3');
    draw();
    expect(place()).toBe('3 / 3');
    await pressButton('Close', dialog('Photos'));
    await userEvent.click(screen.getByRole('link', { name: 'Entry, move-in, photo 1' }));
    draw();
    expect(place()).toBe('1 / 3');
  });
});

describe('the order of the rooms', () => {
  it('changes one place at a time', async () => {
    const rooms = [room('Entry'), room('Hall'), room('Attic')];
    const { next } = show({ report: report({ rooms }) });
    const off = (name: string, way: string) =>
      within(area(name)).getByRole<HTMLButtonElement>('button', { name: `Move ${way}` }).disabled;
    expect(['Entry', 'Hall', 'Attic'].map((name) => [off(name, 'up'), off(name, 'down')])).toEqual([
      [true, false],
      [false, false],
      [false, true],
    ]);
    next(report({ rooms: [rooms[1], rooms[0], rooms[2]] }));
    await pressButton('Move up', area('Hall'));
    expect(actions.moveRoomAction).toHaveBeenCalledWith('hall', 'up');
    const order = () =>
      texts(screen.getAllByRole('heading', { level: 2 })).filter((name) => name !== 'Photos');
    await waitFor(() => expect(order()).toEqual(['Hall', 'Entry', 'Attic']));
    next(report({ rooms: [rooms[1], rooms[2], rooms[0]] }));
    await pressButton('Move down', area('Entry'));
    expect(actions.moveRoomAction).toHaveBeenLastCalledWith('entry', 'down');
    await waitFor(() => expect(order()).toEqual(['Hall', 'Attic', 'Entry']));
    // The menu that was used has the focus also in its new place.
    expect(document.activeElement).toBe(within(area('Entry')).getByLabelText('More for Entry'));
  });
});

describe('the day', () => {
  it('can be put right by the landlord', async () => {
    const { next } = show();
    expect(top()).toBe('Dec 15, 2026 · Edit');
    await pressButton('Edit: Move-in');
    const date = () =>
      within(dialog('Move-in date')).getByLabelText<HTMLInputElement>('Date', { exact: false });
    expect(date().value).toBe('2026-12-15');
    // It is the lease's own day, so there is nothing to compare it with.
    expect(screen.queryByText(/^Lease:/)).toBeNull();
    fireEvent.change(date(), { target: { value: '2030-01-01' } });
    actions.saveDayAction.mockResolvedValueOnce({ message: 'This date is too far ahead.' });
    await pressButton('Save', dialog('Move-in date'));
    expect((await screen.findByRole('alert')).textContent).toBe('This date is too far ahead.');
    fireEvent.change(date(), { target: { value: '2026-12-17' } });
    next(report(), { day: '2026-12-17' });
    await pressButton('Save', dialog('Move-in date'));
    expect(actions.saveDayAction.mock.calls).toEqual([
      ['report-1', '2030-01-01'],
      ['report-1', '2026-12-17'],
    ]);
    expect(await screen.findByText('Move-in date saved')).toBeTruthy();
    expect(await screen.findByText('Dec 17, 2026')).toBeTruthy();
    await pressButton('Edit: Move-in');
    expect(screen.getByText('Lease: Dec 15, 2026')).toBeTruthy();
    // Without one the lease's counts again.
    fireEvent.change(date(), { target: { value: '' } });
    await pressButton('Save', dialog('Move-in date'));
    expect(actions.saveDayAction).toHaveBeenLastCalledWith('report-1', '');
  });

  it('can be added where nobody knows it yet', async () => {
    show({ at: 'MOVE_OUT', day: null, usual: null });
    await pressButton('Add date: Move-out');
    expect(within(dialog('Move-out date')).getByLabelText<HTMLInputElement>('Date').value).toBe('');
  });

  it('is only read by tenants, and once it is confirmed', () => {
    const read: Partial<ConditionView>[] = [
      ...[{ side: 'TENANT' as const }, { report: report({ closed: true }) }, { report: null }],
    ];
    for (const over of read) {
      show(over);
      expect(top()).toBe('Dec 15, 2026');
      cleanup();
    }
    show({ side: 'TENANT', day: null, usual: null });
    expect(document.querySelector('time[datetime="2026-12-15"]')).toBeNull();
    expect(screen.queryByRole('button', { name: /date/ })).toBeNull();
  });
});

describe('photos from a phone', () => {
  const choose = (files: File[], to = 'Kitchen') =>
    fireEvent.change(screen.getByLabelText(`Add photos of ${to}`), { target: { files } });
  /** Answers one after the other, as a test lets it. */
  const answers = () => {
    const waiting: ((answer: Response | Error) => void)[] = [];
    const sent: FormData[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_address: string, { body }: { body: FormData }) =>
          new Promise<Response>((done, fail) => {
            sent.push(body);
            waiting.push((answer) => (answer instanceof Error ? fail(answer) : done(answer)));
          }),
      ),
    );
    return {
      sent,
      answer: async (answer: Response | Error) => {
        await waitFor(() => expect(waiting.length).toBeGreaterThan(0));
        waiting.shift()!(answer);
      },
      open: () => waiting.length,
    };
  };
  const kept = (id: string) => Response.json({ id }, { status: 201 });
  afterEach(() => vi.unstubAllGlobals());

  it('are sent two at a time while somebody goes on', async () => {
    const { next } = show();
    const { sent, answer, open } = answers();
    choose([jpg('1.jpg'), jpg('2.jpg'), jpg('3.jpg')]);
    expect(within(area('Kitchen')).getAllByText('Sending…')).toHaveLength(3);
    await waitFor(() => expect(open()).toBe(2));
    expect(sent.map((body) => body.get('room'))).toEqual(['kitchen', 'kitchen']);
    // Nobody confirms what hasn't arrived.
    expect(
      within(area('Confirmation')).getByRole<HTMLButtonElement>('button', { name: 'Confirm' })
        .disabled,
    ).toBe(true);
    const leaving = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(leaving);
    expect(leaving.defaultPrevented).toBe(true);

    await answer(kept('p2'));
    await waitFor(() => expect(sent).toHaveLength(3));
    await answer(kept('p3'));
    expect(actions.loadConditionAction).not.toHaveBeenCalled();
    const arrived = ['p1', 'p2', 'p3', 'p4'].map((photo) => entry(photo, { photo }));
    next(report({ rooms: [room('Entry'), room('Kitchen', arrived)] }));
    await answer(kept('p4'));
    await waitFor(() =>
      expect(within(area('Kitchen')).getAllByRole('link', { name: /photo/ })).toHaveLength(4),
    );
    expect(screen.queryByText('Sending…')).toBeNull();
    expect(actions.loadConditionAction).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      const free = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(free);
      expect(free.defaultPrevented).toBe(false);
    });
  });

  it('can be sent again when the connection was lost, or left out', async () => {
    show();
    const { sent, answer } = answers();
    choose([jpg('1.jpg'), jpg('2.jpg')]);
    await answer(new TypeError('Failed to fetch'));
    await answer(new Response('', { status: 502 }));
    await waitFor(() =>
      expect(screen.getAllByRole('button', { name: 'Try again' })).toHaveLength(2),
    );
    fireEvent.click(screen.getAllByRole('button', { name: 'Leave this photo out' })[0]);
    expect(screen.getAllByRole('button', { name: 'Try again' })).toHaveLength(1);
    await pressButton('Try again');
    await waitFor(() => expect(sent).toHaveLength(3));
    await answer(kept('p2'));
    await waitFor(() => expect(screen.queryByText('Sending…')).toBeNull());
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('are refused in words', async () => {
    show();
    const { answer, open } = answers();
    choose([jpg('photo.heic', 'image/heic')]);
    expect(within(area('Kitchen')).getByRole('alert').textContent).toBe(
      'Choose photos as JPG or PNG.',
    );
    choose([jpg('large.jpg', 'image/jpeg', 25 * 1024 * 1024 + 1)]);
    expect(screen.getByRole('alert').textContent).toBe('A photo can have up to 25 MB.');
    expect(open()).toBe(0);
    choose([jpg('broken.jpg')]);
    expect(within(area('Kitchen')).queryByRole('alert')).toBeNull();
    await answer(Response.json({ error: 'Choose a JPG or PNG photo.' }, { status: 409 }));
    expect(await screen.findByText('Choose a JPG or PNG photo.')).toBeTruthy();
    expect(screen.queryByText('Sending…')).toBeNull();
  });
});

describe('confirming', () => {
  const confirmed = (by: string) => ({ by, on: '2026-12-16T18:00:00.000Z' });

  it('is one press for the first, about what they saw', async () => {
    const { next } = show();
    next(report({ version: 4, confirmed: { LANDLORD: confirmed('Jordan Mills'), TENANT: null } }));
    await pressButton('Confirm', area('Confirmation'));
    expect(actions.confirmReportAction).toHaveBeenCalledWith('report-1', 4);
    expect(await screen.findByText('Move-in confirmed')).toBeTruthy();
    await waitFor(() =>
      expect(words(area('Confirmation'))).toBe(
        'LandlordJordan MillsDec 16, 2026TenantNot confirmedSigned on paperPDF',
      ),
    );
  });

  it('asks the last one, and then nothing can be changed', async () => {
    const both = { LANDLORD: confirmed('Jordan Mills'), TENANT: confirmed('Alex Rivera') };
    const { next } = show({ report: report({ confirmed: { ...both, LANDLORD: null } }) });
    await pressButton('Confirm', area('Confirmation'));
    expect(actions.confirmReportAction).not.toHaveBeenCalled();
    const question = screen.getByRole('dialog', { name: 'Confirm the move-in condition?' });
    expect(words(question)).toContain('Nobody can change it after that.');
    expect(words(question)).toContain('1 photo, 2 notes');
    next(report({ confirmed: both, closed: true }));
    await pressButton('Confirm', question);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Add room' })).toBeNull());
    expect(names(area('Kitchen'))).toEqual([]);
    expect(screen.queryByLabelText('Add photos of Kitchen')).toBeNull();
    expect(within(area('Entry')).getByText('Nothing added')).toBeTruthy();
    expect(names(area('Confirmation'))).toEqual([]);
    await userEvent.click(screen.getByRole('link', { name: 'Kitchen, move-in, photo 1' }));
    expect(
      within(screen.getByRole('dialog', { name: 'Photos' })).queryByRole('button', {
        name: 'Remove photo',
      }),
    ).toBeNull();
  });

  it('needs something to look at', () => {
    show({ report: report({ rooms: [room('Entry')] }) });
    const side = within(area('Confirmation'));
    expect(side.getByRole<HTMLButtonElement>('button', { name: 'Confirm' }).disabled).toBe(true);
    expect(side.queryByRole('link', { name: 'PDF' })).toBeNull();
    expect(side.queryByRole('button', { name: 'Signed on paper' })).toBeNull();
  });
});

describe('a signature on paper', () => {
  const paper = { by: 'Jordan Mills', on: '2026-12-20T15:00:00.000Z' };
  const signed: Confirmed = { by: 'Alex Rivera', on: '2026-12-18T12:00:00.000Z', paper };
  const jordan: Confirmed = { by: 'Jordan Mills', on: '2026-12-16T18:00:00.000Z' };
  const by = (LANDLORD: Confirmed, TENANT: Confirmed, over: Partial<Report> = {}) =>
    report({ confirmed: { LANDLORD, TENANT }, ...over });
  const rows = () => texts(area('Confirmation').querySelectorAll('dl > div'));

  it('is written down for whoever signed, with its day', async () => {
    const { next } = show({ tenants: ['Alex Rivera', 'Ben Osei'] });
    await pressButton('Signed on paper', area('Confirmation'));
    const box = dialog('Signed on paper');
    const ticks = within(box).getAllByRole<HTMLInputElement>('checkbox');
    expect(within(box).getByRole('group', { name: 'Signed by' })).toBeTruthy();
    expect(ticks.map((tick) => [tick.closest('label')!.textContent, tick.checked])).toEqual([
      ['Alex Rivera', true],
      ['Ben Osei', true],
    ]);
    const date = within(box).getByLabelText<HTMLInputElement>('Signed on');
    expect(date.value).toBe('2026-12-20');
    for (const tick of ticks) await userEvent.click(tick);
    await pressButton('Save', box);
    // It is said where they are chosen, not at the date.
    const alert = await within(box).findByRole('alert');
    expect([alert.textContent, alert.closest('fieldset') !== null]).toEqual([
      ...['Choose who signed.', true],
    ]);
    expect(date.getAttribute('aria-invalid')).toBeNull();
    expect(actions.signedOnPaperAction).not.toHaveBeenCalled();
    await userEvent.click(ticks[0]);
    fireEvent.change(date, { target: { value: '2027-01-18' } });
    actions.signedOnPaperAction.mockResolvedValueOnce({ message: 'This date is in the future.' });
    await pressButton('Save', box);
    await waitFor(() => expect(date.getAttribute('aria-invalid')).toBe('true'));
    expect(within(box).getByRole('alert').textContent).toBe('This date is in the future.');
    fireEvent.change(date, { target: { value: '2026-12-18' } });
    next(by(null, signed));
    await pressButton('Save', box);
    expect(actions.signedOnPaperAction).toHaveBeenLastCalledWith(
      ...['report-1', 4, ['Alex Rivera'], '2026-12-18'],
    );
    expect(await screen.findByText('Signature recorded')).toBeTruthy();
    // The paper itself belongs to the lease.
    expect(screen.getByRole('link', { name: 'Upload it' }).getAttribute('href')).toBe(
      '/leases/lease-1?tab=documents',
    );
    expect(document.activeElement).toBe(area('Confirmation'));
    await waitFor(() =>
      expect(rows()).toEqual([
        'LandlordNot confirmed',
        'TenantAlex RiveraDec 18, 2026, on paperRecorded by Jordan MillsUndo',
      ]),
    );
  });

  it('needs no choice where one person lives there', async () => {
    show({}, { role: 'HELPER', areas: ['REPAIRS'] });
    await pressButton('Signed on paper', area('Confirmation'));
    expect(within(dialog('Signed on paper')).queryByRole('checkbox')).toBeNull();
    await pressButton('Save', dialog('Signed on paper'));
    expect(actions.signedOnPaperAction).toHaveBeenCalledWith(
      ...['report-1', 4, ['Alex Rivera'], '2026-12-20'],
    );
    expect(await screen.findByText('Signature recorded')).toBeTruthy();
    // They can't open the lease's files.
    expect(screen.queryByRole('link', { name: 'Upload it' })).toBeNull();
  });

  it('can be taken back, also once the landlord has confirmed it', async () => {
    const { next } = show({ report: by(jordan, signed, { closed: true }) });
    expect(names(area('Confirmation'))).toEqual(['Undo: Signed on paper']);
    expect(names(area('Kitchen'))).toEqual([]);
    next(by(jordan, null));
    await pressButton('Undo: Signed on paper');
    expect(actions.notOnPaperAction).toHaveBeenCalledWith('report-1');
    expect(await screen.findByText('Signature removed')).toBeTruthy();
    await waitFor(() => expect(rows()[1]).toBe('TenantNot confirmedSigned on paper'));
    expect(document.activeElement).toBe(area('Confirmation'));
  });

  it('stays once the deposit is settled', () => {
    show({ report: by(jordan, signed, { closed: true, settled: true }) });
    expect(names(area('Confirmation'))).toEqual([]);
    cleanup();
    show({ report: by(jordan, null, { closed: true, settled: true }) });
    expect(names(area('Confirmation'))).toEqual([]);
  });

  it('isn’t offered where a tenant has confirmed it, nor to tenants', () => {
    show({ report: by(null, jordan) });
    expect(names(area('Confirmation'))).toEqual(['Confirm']);
    cleanup();
    show({ side: 'TENANT' });
    expect(names(area('Confirmation'))).toEqual(['Confirm']);
  });

  it('never ends it: the landlord’s and the tenant’s word still take one press', async () => {
    show({ report: by(null, signed) });
    await pressButton('Confirm', area('Confirmation'));
    expect(actions.confirmReportAction).toHaveBeenCalledTimes(1);
    cleanup();
    // The tenant sees who wrote it down, can still add something, and confirm it for themselves.
    const { next } = show({ side: 'TENANT', report: by(null, signed) });
    expect(rows()[1]).toBe('TenantAlex RiveraDec 18, 2026, on paperRecorded by Jordan Mills');
    expect(names(area('Entry'))).toContain('Add a note about Entry');
    next(by(null, { by: 'Alex Rivera', on: '2026-12-20T15:00:00.000Z' }));
    await pressButton('Confirm', area('Confirmation'));
    expect(actions.confirmReportAction).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(rows()[1]).toBe('TenantAlex RiveraDec 20, 2026'));
    expect(names(area('Confirmation'))).toEqual([]);
  });
});

describe('a move-out', () => {
  it('stands beside how it was at first', () => {
    show({
      at: 'MOVE_OUT',
      report: report({
        rooms: [
          room(
            'Kitchen',
            [entry('e9', { text: 'Oven cleaned' })],
            [entry('e1', { photo: 'p1' }), entry('e2', { text: 'Small chip' })],
          ),
          room('Bedroom', [], [entry('e5', { photo: 'p5' })]),
          room('Entry', [entry('e6', { photo: 'p6' })]),
          room('Bathroom'),
        ],
      }),
    });
    const columns = (name: string) =>
      texts([...area(name).querySelectorAll('h3')].map((title) => title.parentElement!));
    expect(columns('Kitchen')).toEqual([
      'Move-inSmall chipJordan Mills, Dec 16, 2026',
      'Move-outOven cleanedJordan Mills, Dec 16, 2026EditMoveRemove',
    ]);
    expect(columns('Bedroom')).toEqual(['Move-in', 'Move-outNothing added']);
    expect(columns('Entry')).toEqual(['Move-inNothing added', 'Move-out']);
    expect(columns('Bathroom')).toEqual([]);
    // What was written down at first stays as it is.
    expect(screen.queryByRole('button', { name: 'More for “Small chip”' })).toBeNull();
    expect(screen.getByRole('button', { name: 'More for “Oven cleaned”' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Kitchen, move-in, photo 1' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Entry, move-out, photo 1' })).toBeTruthy();
  });
});

describe('before there is a report', () => {
  it('can be begun', async () => {
    const { next } = show({ report: null, moveOut: false, day: null });
    expect(screen.getByRole('heading', { name: 'No photos yet' })).toBeTruthy();
    expect(screen.queryByRole('navigation')).toBeNull();
    expect(document.querySelector('time')).toBeNull();
    next(report());
    await pressButton('Start');
    expect(actions.startReportAction).toHaveBeenCalledWith('lease-1', 'move-in');
    expect(await screen.findByRole('heading', { name: 'Kitchen' })).toBeTruthy();
  });

  it('has nothing to press where it is too late', () => {
    show({ report: null, open: false });
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('the pages', () => {
  const manager = { organizationId: 'org-1', subjectId: 'user-1', name: 'Jordan', role: 'MANAGER' };
  beforeEach(() =>
    server.session.mockImplementation((role: string) =>
      role === 'MANAGER' ? manager : { ...manager, role, name: 'Alex', tenantId: 'tenant-1' },
    ),
  );
  const managers = (at?: string) =>
    LeaseConditionPage({
      params: Promise.resolve({ id: 'lease-1' }),
      searchParams: Promise.resolve({ at }),
    });
  const tenants = (query: { lease?: string; at?: string }) =>
    TenantConditionPage({ searchParams: Promise.resolve(query) });

  it('head the landlord’s with the home, and lead back to the lease', async () => {
    server.load.mockResolvedValue(view({ at: 'MOVE_OUT', tenants: ['Alex Rivera', 'Ben Osei'] }));
    const head = vi.fn();
    render(
      <PageHeaderContext.Provider value={head}>
        <ToastProvider>{await managers('move-out')}</ToastProvider>
      </PageHeaderContext.Provider>,
    );
    expect(head).toHaveBeenCalledWith({
      title: 'Maple Court 4B · Move-out',
      meta: 'Alex Rivera, Ben Osei',
      back: { href: '/leases/lease-1', label: 'Lease' },
      actions: [],
    });
    expect(server.load).toHaveBeenCalledWith(
      { organizationId: 'org-1', side: 'LANDLORD', id: 'user-1', name: 'Jordan' },
      'lease-1',
      'MOVE_OUT',
    );
    await managers('whatever');
    expect(server.load.mock.lastCall![2]).toBe('MOVE_IN');
  });

  it('are the tenant’s own', async () => {
    server.load.mockResolvedValue(view({ side: 'TENANT' }));
    render(<ToastProvider>{await tenants({ lease: 'lease-1' })}</ToastProvider>);
    expect(screen.getByRole('link', { name: 'Move-out' }).getAttribute('href')).toBe(
      '/condition?lease=lease-1&at=move-out',
    );
    expect(server.load).toHaveBeenCalledWith(
      { organizationId: 'org-1', side: 'TENANT', id: 'tenant-1', name: 'Alex' },
      'lease-1',
      'MOVE_IN',
    );
  });

  it('are not there for anybody else', async () => {
    server.load.mockResolvedValue(null);
    await expect(managers()).rejects.toThrow('not found');
    await expect(tenants({ lease: 'of-another' })).rejects.toThrow('not found');
    server.load.mockClear();
    await expect(tenants({})).rejects.toThrow('not found');
    expect(server.load).not.toHaveBeenCalled();
  });
});
