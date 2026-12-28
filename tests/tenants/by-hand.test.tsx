// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  ...{ refresh: vi.fn(), load: vi.fn(), removal: vi.fn(), erase: vi.fn(), choices: vi.fn() },
  ...{ merge: vi.fn(), saveNote: vi.fn(), deleteNote: vi.fn(), remind: vi.fn() },
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock('@/components/shell/go', async (original) => ({
  ...(await original<typeof import('@/components/shell/go')>()),
  load: mocks.load,
}));
vi.mock('@/app/(manager)/tenants/actions', () => ({
  loadTenantRemovalAction: mocks.removal,
  deleteTenantAction: mocks.erase,
  loadMergeChoicesAction: mocks.choices,
  mergeTenantAction: mocks.merge,
  saveNoteAction: mocks.saveNote,
  deleteNoteAction: mocks.deleteNote,
}));
vi.mock('@/app/(manager)/notifications/actions', () => ({ setRemindersAction: mocks.remind }));

import { NoteMenu } from '@/app/(manager)/tenants/[id]/NoteMenu';
import { ReminderSettings } from '@/app/(manager)/tenants/[id]/ReminderSettings';
import { TenantActions } from '@/app/(manager)/tenants/[id]/TenantActions';
import { Timeline } from '@/app/(manager)/tenants/[id]/Timeline';
import { ToastProvider } from '@/components/ui';
import type { MergeChoice, MergeChoices } from '@/lib/tenants/merge';
import type { Way } from '@/lib/tenants/reminders';
import { browserParts } from '../lease-editor/fixture';
import { pressButton } from '../press';

beforeEach(browserParts);
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const dialog = () => screen.getByRole<HTMLDialogElement>('dialog');
const asks = () => [
  dialog().querySelector('h2')!.textContent,
  dialog().querySelector('.dialog-description')!.textContent,
  ...[...dialog().querySelectorAll('.alert')].map(({ textContent }) => textContent),
];
const answers = () =>
  [...dialog().querySelectorAll('.dialog-foot button')].map(({ textContent }) => textContent);
const said = async (text: string) =>
  expect((await screen.findByText(text)).closest('.toast')).toBeTruthy();

const back = '/tenants?view=directory&q=al';
const showActions = () =>
  render(
    <ToastProvider>
      <TenantActions id="alex" name="Alex Rivera" returnTo={back} />
    </ToastProvider>,
  );

describe('a tenant who was added by mistake', () => {
  const open = async () => {
    await pressButton('Delete tenant');
    await screen.findByRole('dialog');
  };

  it('is deleted after a question that names what goes with them', async () => {
    mocks.removal.mockResolvedValue({ kept: [], gone: ['2 notes', 'their login'] });
    mocks.erase.mockResolvedValue({ deleted: true });
    showActions();
    await open();
    expect(asks()).toEqual([
      'Delete Alex Rivera?',
      'This also deletes 2 notes and their login. It can’t be undone.',
    ]);
    expect(answers()).toEqual(['Cancel', 'Delete tenant']);
    await pressButton('Delete tenant', dialog());
    // Their page is gone, so it leads back to the list as it was.
    await waitFor(() => expect(mocks.load).toHaveBeenCalledExactlyOnceWith(back));
    expect(mocks.removal).toHaveBeenCalledExactlyOnceWith('alex');
    expect(mocks.erase).toHaveBeenCalledExactlyOnceWith('alex', ['2 notes', 'their login']);
  });

  it('stays with what is on record about them', async () => {
    mocks.removal.mockResolvedValue({ kept: ['1 lease', '3 messages'], gone: ['their login'] });
    showActions();
    await open();
    expect(asks()).toEqual([
      'Alex Rivera can’t be deleted',
      'They still have 1 lease and 3 messages, so they stay on record. ' +
        'If they were added twice, merge them instead.',
    ]);
    expect(answers()).toEqual(['Close']);
    await userEvent.click(within(dialog()).getAllByRole('button', { name: 'Close' }).at(-1)!);
    expect(mocks.erase).not.toHaveBeenCalled();
    expect(document.activeElement?.textContent).toBe('Delete tenant');
  });

  it('is asked about once more when something has changed meanwhile', async () => {
    mocks.removal.mockResolvedValue({ kept: [], gone: [] });
    mocks.erase.mockResolvedValueOnce({ removal: { kept: [], gone: ['1 note'] } });
    mocks.erase.mockResolvedValueOnce(null);
    showActions();
    await open();
    await pressButton('Delete tenant', dialog());
    await waitFor(() =>
      expect(asks()).toEqual([
        'Delete Alex Rivera?',
        'This also deletes 1 note. It can’t be undone.',
        'This has changed since you opened it.',
      ]),
    );
    await pressButton('Delete tenant', dialog());
    expect(await screen.findByText('This tenant is gone. Reload the page.')).toBeTruthy();
    expect(mocks.load).not.toHaveBeenCalled();
  });

  it('says so when nothing can be found out', async () => {
    mocks.removal.mockRejectedValueOnce(new Error('offline'));
    mocks.removal.mockResolvedValueOnce(null);
    showActions();
    await pressButton('Delete tenant');
    await said('The tenant could not be deleted. Try again.');
    await pressButton('Delete tenant');
    await said('This tenant is gone. Reload the page.');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('a tenant who was added twice', () => {
  const choice = (id: string, name: string, over: Partial<MergeChoice> = {}): MergeChoice => ({
    ...{ id, name, email: `${id}@example.test`, phone: null, home: null, login: null },
    ...{ same: false, signsAnew: false, ...over },
  });
  const others = [
    choice('dana', 'Dana Das', { home: 'Maple Court 2B' }),
    choice('kim', 'Kim Lee', { email: null, phone: '(512) 555-0101' }),
    choice('pat', 'Pat', { email: null }),
  ];
  const twin = choice('twin', 'alex rivera', {
    ...{ same: true, home: 'Maple Court 4B', phone: '(512) 555-0147' },
  });
  const open = async (choices: MergeChoices) => {
    mocks.choices.mockResolvedValue(choices);
    showActions();
    await pressButton('Merge tenant');
    return screen.findByLabelText<HTMLSelectElement>('Into');
  };
  const groups = (select: HTMLSelectElement) =>
    [...select.children].map((one) =>
      one instanceof HTMLOptGroupElement
        ? [one.label, [...one.children].map(({ textContent }) => textContent)]
        : one.textContent,
    );
  /** What is said below the field. */
  const hint = () => dialog().querySelector('.hint')?.textContent ?? '';

  it('is shown first those who look like the same person', async () => {
    expect(groups(await open({ login: null, others: [...others, twin] }))).toEqual([
      'Choose a tenant',
      ['Maybe the same person', ['alex rivera · Maple Court 4B · twin@example.test']],
      [
        'Everyone else',
        ['Dana Das · Maple Court 2B · dana@example.test', 'Kim Lee · (512) 555-0101', 'Pat'],
      ],
    ]);
    expect(asks().slice(0, 2)).toEqual([
      'Merge Alex Rivera',
      'Everything on record goes to the other tenant. This can’t be undone.',
    ]);
    expect(answers()).toEqual(['Cancel', 'Merge']);
    cleanup();
    // One list where there is nothing to tell apart.
    expect(groups(await open({ login: null, others }))).toEqual([
      ...['Choose a tenant', 'Dana Das · Maple Court 2B · dana@example.test'],
      ...['Kim Lee · (512) 555-0101', 'Pat'],
    ]);
    cleanup();
    expect(groups(await open({ login: null, others: [twin] }))).toEqual([
      'Choose a tenant',
      ['Maybe the same person', ['alex rivera · Maple Court 4B · twin@example.test']],
    ]);
  });

  it('is told which login goes on, and what has to be signed again', async () => {
    const mine = 'alex@example.test';
    const select = await open({
      login: mine,
      others: [
        { ...twin, login: 'twin@example.test', signsAnew: true },
        { ...others[0], login: 'dana@example.test' },
        { ...others[1], signsAnew: true },
        others[2],
      ],
    });
    const stops = (login: string) => `They sign in with ${login}. ${mine} stops working.`;
    const again = 'The lease that waits for signatures has to be sent again.';
    expect(hint()).toBe('');
    fireEvent.change(select, { target: { value: 'twin' } });
    expect(hint()).toBe(`${stops('twin@example.test')} ${again}`);
    fireEvent.change(select, { target: { value: 'dana' } });
    expect(hint()).toBe(stops('dana@example.test'));
    fireEvent.change(select, { target: { value: 'kim' } });
    expect(hint()).toBe(again);
    fireEvent.change(select, { target: { value: 'pat' } });
    expect(hint()).toBe('');
    cleanup();
    // Nobody loses a login who has none.
    const other = await open({ login: null, others: [{ ...twin, login: 'twin@example.test' }] });
    fireEvent.change(other, { target: { value: 'twin' } });
    expect(hint()).toBe('');
  });

  it('is one tenant afterwards, whose page comes next', async () => {
    mocks.merge.mockResolvedValueOnce({ problems: { into: 'Choose a tenant.' } });
    mocks.merge.mockResolvedValueOnce({ problems: {}, message: 'Turn one off first.' });
    mocks.merge.mockResolvedValueOnce({ saved: true, tenantId: 'stays' });
    const select = await open({ login: null, others: [twin] });
    await pressButton('Merge', dialog());
    expect((await screen.findByRole('alert')).textContent).toBe('Choose a tenant.');
    await waitFor(() => expect(document.activeElement).toBe(select));

    fireEvent.change(select, { target: { value: 'twin' } });
    await pressButton('Merge', dialog());
    await screen.findByText('Turn one off first.');
    // What was chosen is still chosen.
    expect(select.value).toBe('twin');
    expect(mocks.load).not.toHaveBeenCalled();
    await pressButton('Merge', dialog());
    await waitFor(() => expect(mocks.load).toHaveBeenCalledOnce());
    // It is not always the page of the one who was chosen.
    const [path, query] = mocks.load.mock.calls[0][0].split('?');
    expect(path).toBe('/tenants/stays');
    expect(Object.fromEntries(new URLSearchParams(query))).toEqual({
      ...{ returnTo: back, notice: 'merged' },
    });
    expect(mocks.merge.mock.calls.map(([id, data]) => [id, data.get('into')])).toEqual([
      ['alex', ''],
      ['alex', 'twin'],
      ['alex', 'twin'],
    ]);
  });

  it('has to have somebody to be merged with', async () => {
    showActions();
    mocks.choices.mockResolvedValueOnce({ login: null, others: [] });
    await pressButton('Merge tenant');
    await said('There is no other tenant.');
    mocks.choices.mockResolvedValueOnce(null);
    await pressButton('Merge tenant');
    await said('This tenant is gone. Reload the page.');
    mocks.choices.mockRejectedValueOnce(new Error('offline'));
    await pressButton('Merge tenant');
    await said('That did not work. Try again.');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('a note about a tenant', () => {
  const show = () =>
    render(
      <ToastProvider>
        <Timeline
          entries={['Has a dog', 'Has a cat'].map((text, at) => (
            <li key={text}>
              {text}
              <NoteMenu tenantId="alex" id={`n${at}`} text={text} />
            </li>
          ))}
        />
      </ToastProvider>,
    );
  const choose = async (note: string, what: string) => {
    const menu = screen.getByRole('button', { name: `More for “${note}”` });
    await userEvent.click(menu);
    await userEvent.click(within(menu.closest('li')!).getByRole('button', { name: what }));
    return menu;
  };

  it('can be put right', async () => {
    mocks.saveNote.mockResolvedValueOnce({ problems: { body: 'Write a note before saving.' } });
    mocks.saveNote.mockResolvedValueOnce({ saved: true });
    show();
    const menu = await choose('Has a cat', 'Edit');
    expect(dialog().querySelector('h2')!.textContent).toBe('Edit note');
    const text = within(dialog()).getByLabelText<HTMLTextAreaElement>('Note');
    expect([text.value, text.maxLength]).toEqual(['Has a cat', 2000]);
    fireEvent.change(text, { target: { value: ' ' } });
    await pressButton('Save', dialog());
    expect((await screen.findByRole('alert')).textContent).toBe('Write a note before saving.');
    fireEvent.change(text, { target: { value: 'Has two cats' } });
    await pressButton('Save', dialog());
    await said('Note saved');
    expect(document.activeElement).toBe(menu);
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(mocks.saveNote.mock.calls.map(([who, id, data]) => [who, id, data.get('body')])).toEqual(
      [
        ['alex', 'n1', ' '],
        ['alex', 'n1', 'Has two cats'],
      ],
    );
  });

  it('can be deleted, after a question', async () => {
    mocks.deleteNote.mockResolvedValueOnce({ message: 'This note was deleted.' });
    mocks.deleteNote.mockResolvedValueOnce({});
    show();
    await choose('Has a dog', 'Delete');
    expect(asks()).toEqual(['Delete this note?', 'This can’t be undone.']);
    await pressButton('Delete', dialog());
    expect(await screen.findByText('This note was deleted.')).toBeTruthy();
    expect(mocks.refresh).not.toHaveBeenCalled();
    await pressButton('Delete', dialog());
    await said('Note deleted');
    expect(mocks.deleteNote.mock.calls).toEqual([
      ['alex', 'n0'],
      ['alex', 'n0'],
    ]);
    // Its line goes, so the list has the focus.
    expect(document.activeElement?.tagName).toBe('OL');
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });
});

describe('how a tenant is reminded of rent', () => {
  const show = (email: Way | null, text: Way | null = null) =>
    render(
      <ToastProvider>
        <ReminderSettings tenantId="alex" who="Alex" email={email} text={text} />
      </ToastProvider>,
    );
  const rows = () =>
    within(screen.getByRole('list', { name: 'Rent reminders' }))
      .getAllByRole('listitem')
      // Without the question that waits beside it.
      .map((row) => row.querySelector('strong')!.parentElement!.textContent);
  const turn = (name: string) => screen.getByRole<HTMLButtonElement>('switch', { name });

  it('says where a reminder goes, or why it goes nowhere', () => {
    show({ on: true, to: 'alex@example.test' }, { on: false, why: 'no phone on file' });
    expect(rows()).toEqual([
      'Rent reminders by email · alex@example.test',
      'Rent reminders by text · no phone on file',
    ]);
    // An address stays as it is typed, also where a line begins with it.
    expect(screen.getByText('alex@example.test').className).toMatch(/exact/);
    expect(screen.getByText('no phone on file').className).not.toMatch(/exact/);
    cleanup();
    show(null, { on: false, to: '(512) 555-0126' });
    expect(rows()).toEqual(['Rent reminders by text · (512) 555-0126']);
  });

  it('is turned off and on by email', async () => {
    mocks.remind.mockResolvedValueOnce({});
    mocks.remind.mockResolvedValueOnce({ problem: 'This tenant was deleted.' });
    show({ on: true, to: 'alex@example.test' });
    fireEvent.click(turn('Rent reminders by email'));
    await said('Rent reminders by email are off');
    fireEvent.click(turn('Rent reminders by email'));
    await said('This tenant was deleted.');
    expect(mocks.remind.mock.calls).toEqual([
      ['alex', 'EMAIL', false],
      ['alex', 'EMAIL', false],
    ]);
  });

  it('is by text only with their consent', async () => {
    mocks.remind.mockResolvedValue({});
    show(null, { on: false, to: '(512) 555-0126' });
    fireEvent.click(turn('Rent reminders by text'));
    expect(asks()).toEqual([
      'Text Alex about rent?',
      'Only if Alex agreed to get texts. They can reply STOP at any time.',
    ]);
    expect(answers()).toEqual(['Cancel', 'Alex agreed']);
    expect(mocks.remind).not.toHaveBeenCalled();
    await pressButton('Alex agreed', dialog());
    await said('Rent reminders by text are on');
    expect(mocks.remind).toHaveBeenCalledExactlyOnceWith('alex', 'SMS', true);
    cleanup();
    // Nobody is asked before they stop.
    show(null, { on: true, to: '(512) 555-0126' });
    fireEvent.click(turn('Rent reminders by text'));
    await said('Rent reminders by text are off');
    expect(mocks.remind).toHaveBeenLastCalledWith('alex', 'SMS', false);
  });

  it('stays as it is where nothing could be sent', () => {
    show(
      { on: false, why: 'turned off by Alex', disabled: true },
      { on: false, why: '555-0126 can’t get texts', disabled: true },
    );
    expect(turn('Rent reminders by email').disabled).toBe(true);
    expect(turn('Rent reminders by text').disabled).toBe(true);
  });
});
