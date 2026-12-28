// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ refresh: vi.fn(), save: vi.fn(), erase: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock('@/app/(manager)/maintenance/actions', () => ({
  saveCommentAction: mocks.save,
  deleteCommentAction: mocks.erase,
}));

import { RepairActivity } from '@/components/maintenance/RepairActivity';
import type { ActivityEntry } from '@/components/maintenance/editor-view';
import { ToastProvider } from '@/components/ui';
import { browserParts } from '../lease-editor/fixture';
import { pressButton } from '../press';

beforeEach(() => {
  vi.stubEnv('TZ', 'America/Chicago');
  browserParts();
  mocks.save.mockResolvedValue({ saved: true });
  mocks.erase.mockResolvedValue({});
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

const entry = (id: string, over: Partial<ActivityEntry> = {}): ActivityEntry => ({
  ...{ id, title: 'New → Assigned', createdAt: '2026-12-21T01:30:00.000Z', comment: false },
  ...{ edited: false, correctable: false, author: 'Jordan Mills' },
  ...over,
});
const comment = (over: Partial<ActivityEntry> = {}) =>
  entry('c1', {
    ...{ title: 'Jordan Mills', author: undefined, comment: true, correctable: true },
    body: 'Keyline comes on Monday.',
    ...over,
  });
const show = (...entries: ActivityEntry[]) =>
  render(
    <ToastProvider>
      <RepairActivity entries={entries} />
    </ToastProvider>,
  );
const lines = () => screen.getAllByRole('listitem').filter((one) => !one.closest('.row-menu'));
const menus = () => screen.queryAllByRole('button', { name: /^More for / });
const dialog = () => screen.getByRole<HTMLDialogElement>('dialog');
async function choose(what: string) {
  await userEvent.click(menus()[0]);
  await userEvent.click(screen.getByRole('button', { name: what }));
}
const said = async (text: string) =>
  expect((await screen.findByText(text)).closest('.toast')).toBeTruthy();

describe('what has happened to a repair', () => {
  it('says what, when and by whom', () => {
    show(comment({ edited: true }), entry('e1'));
    const [written, changed] = lines();
    expect(within(written).getByText('Keyline comes on Monday.')).toBeTruthy();
    // It was the evening before where they are.
    expect(written.textContent).toMatch(/Jordan MillsDec 20, 2026, 7:30\sPM · Edited/);
    expect(changed.textContent).toMatch(/^New → AssignedDec 20, 2026, 7:30\sPMJordan Mills$/);
    // Only what somebody wrote can be put right.
    expect(menus()).toHaveLength(1);
  });

  it('is short until somebody wants all of it', async () => {
    show(...Array.from({ length: 10 }, (_, at) => entry(`e${at}`)));
    expect(lines()).toHaveLength(8);
    await userEvent.click(screen.getByRole('button', { name: 'Show all 10 updates' }));
    expect(lines()).toHaveLength(10);
    await userEvent.click(screen.getByRole('button', { name: 'Show recent activity' }));
    expect(lines()).toHaveLength(8);
    cleanup();
    show(...Array.from({ length: 8 }, (_, at) => entry(`e${at}`)));
    expect(screen.queryByRole('button', { name: /^Show/ })).toBeNull();
    cleanup();
    show();
    expect(screen.getByText('No activity yet.')).toBeTruthy();
  });
});

describe('a comment of the office', () => {
  it('is named by its first words', () => {
    const long = 'Keyline comes on Monday\n morning, between eight and ten, with a new lock.';
    show(comment({ body: long }), comment({ id: 'c2', body: 'Done.' }));
    expect(menus().map((menu) => menu.getAttribute('aria-label') ?? menu.textContent)).toEqual([
      ...['More for “Keyline comes on Monday morning, between…”', 'More for “Done.”'],
    ]);
  });

  it('can be put right', async () => {
    mocks.save.mockResolvedValueOnce({ problems: { comment: 'Write a comment.' } });
    mocks.save.mockResolvedValueOnce({ problems: {}, message: 'This comment was deleted.' });
    show(comment());
    await choose('Edit');
    const text = within(dialog()).getByLabelText<HTMLTextAreaElement>('Comment');
    expect([text.value, text.maxLength]).toEqual(['Keyline comes on Monday.', 2000]);
    fireEvent.change(text, { target: { value: '' } });
    await pressButton('Save', dialog());
    await waitFor(() => expect(text.getAttribute('aria-invalid')).toBe('true'));
    expect(document.activeElement).toBe(text);
    expect(screen.getByRole('alert').textContent).toBe('Write a comment.');

    fireEvent.change(text, { target: { value: 'Keyline comes on Tuesday.' } });
    await pressButton('Save', dialog());
    await screen.findByText('This comment was deleted.');
    expect(mocks.refresh).not.toHaveBeenCalled();

    await pressButton('Save', dialog());
    await said('Comment saved');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(mocks.save.mock.calls.map(([id, data]) => [id, data.get('comment')])).toEqual([
      ['c1', ''],
      ['c1', 'Keyline comes on Tuesday.'],
      ['c1', 'Keyline comes on Tuesday.'],
    ]);
    // Its line stays, and so does the focus.
    expect(document.activeElement).toBe(menus()[0]);
  });

  it('can be deleted, after a question', async () => {
    mocks.erase.mockResolvedValueOnce({
      message: 'Only whoever wrote it can change this comment.',
    });
    mocks.erase.mockRejectedValueOnce(new Error('offline'));
    show(comment(), entry('e1'));
    await choose('Delete');
    expect(dialog().querySelector('h2')!.textContent).toBe('Delete this comment?');
    expect(within(dialog()).getByText('This can’t be undone.')).toBeTruthy();
    await pressButton('Cancel', dialog());
    expect(mocks.erase).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(menus()[0]);

    await choose('Delete');
    await pressButton('Delete', dialog());
    await screen.findByText('Only whoever wrote it can change this comment.');
    await pressButton('Delete', dialog());
    await screen.findByText('The comment could not be deleted. Try again.');
    expect(mocks.refresh).not.toHaveBeenCalled();
    await pressButton('Delete', dialog());
    await said('Comment deleted');
    expect(mocks.erase.mock.calls).toEqual(Array(3).fill(['c1']));
    expect(mocks.refresh).toHaveBeenCalledOnce();
    // Its line is about to go: the list has the focus.
    expect(document.activeElement).toBe(screen.getByRole('list', { hidden: false }));
  });
});
