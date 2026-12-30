// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  ...{ refresh: vi.fn(), add: vi.fn(), save: vi.fn(), remove: vi.fn() },
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock('@/components/notes/actions', () => ({
  ...{ addNoteAction: mocks.add, saveNoteAction: mocks.save, deleteNoteAction: mocks.remove },
}));

import { LatestNotes, NotesCard } from '@/components/notes/Notes';
import { ToastProvider } from '@/components/ui';
import type { Note } from '@/lib/notes/core';
import { browserParts } from '../lease-editor/fixture';
import { pressButton } from '../press';

beforeEach(browserParts);
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const about = { unitId: 'home' };
const note = (id: string, text: string, over: Partial<Note> = {}): Note => ({
  ...{ id, text, by: 'Morgan', on: '2026-12-05', edited: false },
  ...over,
});
const dog = note('n0', 'Has a dog', { on: '2026-12-06', edited: true });
const cat = note('n1', 'Has a cat\nand a fish');

const showCard = (notes: Note[], heading?: 'h3') =>
  render(
    <ToastProvider>
      <NotesCard about={about} notes={notes} heading={heading} />
    </ToastProvider>,
  );
const changed = vi.fn();
const showLatest = (notes: Note[], noteCount = notes.length) =>
  render(
    <ToastProvider>
      <LatestNotes
        {...{ about, notes, noteCount, changed }}
        all="/properties/maple?unit=home#notes"
      />
    </ToastProvider>,
  );
/** What is written, and what stands under it. */
const told = () =>
  screen
    .queryAllByRole('listitem')
    .map((line) => [
      line.querySelector('p')!.textContent,
      line.querySelector('small')!.textContent,
    ]);
const dialog = () => screen.getByRole<HTMLDialogElement>('dialog');
const said = async (text: string) =>
  expect((await screen.findByText(text)).closest('.toast')).toBeTruthy();
const choose = async (of: string, what: string) => {
  const menu = screen.getByRole('button', { name: `More for “${of}”` });
  await userEvent.click(menu);
  await userEvent.click(within(menu.closest('li')!).getByRole('button', { name: what }));
  return menu;
};

describe('the notes on a page', () => {
  it('say who wrote them, when, and whether they were changed', () => {
    showCard([dog, cat]);
    const card = screen.getByRole('region', { name: 'Notes' });
    // A link from elsewhere leads here.
    expect(card.id).toBe('notes');
    expect(told()).toEqual([
      ['Has a dog', 'Dec 6, 2026 · Morgan · Edited'],
      ['Has a cat\nand a fish', 'Dec 5, 2026 · Morgan'],
    ]);
    expect(within(card).getByRole('heading', { level: 2 }).textContent).toBe('Notes');
    cleanup();
    showCard([], 'h3');
    expect(screen.getByRole('heading', { level: 3 }).textContent).toBe('Notes');
  });

  it('are a heading and a button where there are none', () => {
    showCard([]);
    expect(screen.getByRole('region', { name: 'Notes' }).textContent).toBe('NotesAdd');
    expect(told()).toEqual([]);
  });

  it('begin with the latest where there are many', async () => {
    showCard(Array.from({ length: 8 }, (_, n) => note(`n${n}`, `Note ${n}`)));
    expect(told()).toHaveLength(5);
    await pressButton('Show all 8');
    expect(told()).toHaveLength(8);
  });
});

describe('a note', () => {
  it('is written in a dialog that says who reads it', async () => {
    mocks.add.mockResolvedValueOnce({ problems: { body: 'Write a note before saving.' } });
    mocks.add.mockResolvedValueOnce({ problems: {}, message: 'This home was deleted.' });
    mocks.add.mockResolvedValueOnce({ saved: true });
    showCard([]);
    const button = screen.getByRole('button', { name: 'Add note' });
    await userEvent.click(button);
    expect(dialog().querySelector('h2')!.textContent).toBe('Add note');
    const text = within(dialog()).getByLabelText<HTMLTextAreaElement>('Note');
    expect([text.value, text.maxLength]).toEqual(['', 2000]);
    expect(within(dialog()).getByText('Only your team sees this.')).toBeTruthy();
    await pressButton('Save', dialog());
    expect((await screen.findByRole('alert')).textContent).toBe('Write a note before saving.');
    fireEvent.change(text, { target: { value: 'Has a dog' } });
    await pressButton('Save', dialog());
    expect(await screen.findByText('This home was deleted.')).toBeTruthy();
    // Nothing that was typed is lost.
    expect(text.value).toBe('Has a dog');
    expect(mocks.refresh).not.toHaveBeenCalled();
    await pressButton('Save', dialog());
    await said('Note added');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(button);
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(mocks.add.mock.calls.map(([it, data]) => [it, data.get('body')])).toEqual([
      [about, ''],
      [about, 'Has a dog'],
      [about, 'Has a dog'],
    ]);
  });

  it('can be put right', async () => {
    mocks.save.mockResolvedValueOnce({ problems: { body: 'Write a note before saving.' } });
    mocks.save.mockResolvedValueOnce({ saved: true });
    showCard([dog, cat]);
    const menu = await choose('Has a cat and a fish', 'Edit');
    expect(dialog().querySelector('h2')!.textContent).toBe('Edit note');
    const text = within(dialog()).getByLabelText<HTMLTextAreaElement>('Note');
    expect([text.value, text.maxLength]).toEqual(['Has a cat\nand a fish', 2000]);
    fireEvent.change(text, { target: { value: ' ' } });
    await pressButton('Save', dialog());
    expect((await screen.findByRole('alert')).textContent).toBe('Write a note before saving.');
    fireEvent.change(text, { target: { value: 'Has two cats' } });
    await pressButton('Save', dialog());
    await said('Note saved');
    expect(document.activeElement).toBe(menu);
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(mocks.save.mock.calls.map(([it, id, data]) => [it, id, data.get('body')])).toEqual([
      [about, 'n1', ' '],
      [about, 'n1', 'Has two cats'],
    ]);
  });

  it('can be deleted, after a question', async () => {
    mocks.remove.mockResolvedValueOnce({ message: 'This note was deleted.' });
    mocks.remove.mockResolvedValueOnce({});
    showCard([dog, cat]);
    await choose('Has a dog', 'Delete');
    expect(dialog().textContent).toContain('Delete this note?This can’t be undone.');
    await pressButton('Delete', dialog());
    expect(await screen.findByText('This note was deleted.')).toBeTruthy();
    expect(mocks.refresh).not.toHaveBeenCalled();
    await pressButton('Delete', dialog());
    await said('Note deleted');
    expect(mocks.remove.mock.calls).toEqual([
      [about, 'n0'],
      [about, 'n0'],
    ]);
    // Its line goes, so the card has the focus.
    expect(document.activeElement).toBe(screen.getByRole('region', { name: 'Notes' }));
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });
});

describe('the latest notes, in a panel', () => {
  it('lead to all of them where there are more', () => {
    showLatest([dog, cat]);
    expect(told().map(([text]) => text)).toEqual(['Has a dog', 'Has a cat\nand a fish']);
    expect(screen.queryByRole('link')).toBeNull();
    cleanup();
    showLatest([dog, cat, note('n2', 'Has a bird')], 12);
    const all = screen.getByRole('link', { name: 'All 12 notes' });
    expect(all.getAttribute('href')).toBe('/properties/maple?unit=home#notes');
    cleanup();
    showLatest([]);
    expect(screen.getByRole('heading').parentElement!.parentElement!.textContent).toBe('NotesAdd');
  });

  it('change with what the panel shows, not with the page', async () => {
    mocks.add.mockResolvedValue({ saved: true });
    mocks.save.mockResolvedValue({ saved: true });
    mocks.remove.mockResolvedValue({});
    showLatest([dog]);
    await pressButton('Add note');
    fireEvent.change(within(dialog()).getByLabelText('Note'), { target: { value: 'Quiet' } });
    await pressButton('Save', dialog());
    await waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
    await choose('Has a dog', 'Edit');
    await pressButton('Save', dialog());
    await waitFor(() => expect(changed).toHaveBeenCalledTimes(2));
    await choose('Has a dog', 'Delete');
    await pressButton('Delete', dialog());
    await waitFor(() => expect(changed).toHaveBeenCalledTimes(3));
    expect(document.activeElement?.tagName).toBe('SECTION');
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
});
