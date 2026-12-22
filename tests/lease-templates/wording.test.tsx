// @vitest-environment jsdom
import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { WordingEditor, type WordingHandle } from '@/components/lease-document/WordingEditor';
import { PickList } from '@/components/lease-document/PickList';
import { useAutosave, type SaveOutcome } from '@/components/lease-document/useAutosave';
import { useHistory } from '@/components/lease-document/useHistory';
import {
  besideField,
  changeEnd,
  paintWording,
  readWording,
  selectWording,
  stepAfter,
  stepBefore,
  wordingSelection,
  type ChipLook,
} from '@/components/lease-document/wording-dom';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const look = (key: string): ChipLook => ({ text: key === 'monthly_rent' ? 'Monthly rent' : key, tone: 'lease' });
const box = (value: string) => {
  const root = document.createElement('div');
  root.contentEditable = 'true';
  document.body.append(root);
  paintWording(root, value, look);
  return root;
};

describe('wording on the page', () => {
  const samples = [
    '', 'Plain text.', '{{monthly_rent}}', 'Pay {{monthly_rent}} now.', '{{a}}{{b}}',
    'One\nTwo\n', '\n{{a}}\n', 'Ends in {{a}}', 'Odd {{ brace }} and {{Bad}}',
  ];

  it('reads back exactly what it shows', () => {
    for (const value of samples) expect(readWording(box(value)), JSON.stringify(value)).toBe(value);
  });

  it('puts the caret at any offset outside a field and finds it again', () => {
    for (const value of samples) {
      const root = box(value);
      for (let at = 0; at <= value.length; at++) {
        const inside = [...value.matchAll(/\{\{[a-z_]+\}\}/g)].some((m) => at > m.index && at < m.index + m[0].length);
        if (inside) continue;
        selectWording(root, at);
        expect(wordingSelection(root), `${JSON.stringify(value)} at ${at}`).toEqual({ start: at, end: at });
      }
    }
  });

  it('steps over a field as one character', () => {
    const value = 'Pay {{monthly_rent}} now';
    expect(stepAfter(value, 4)).toBe('{{monthly_rent}}'.length);
    expect(stepBefore(value, 20)).toBe('{{monthly_rent}}'.length);
    expect(stepBefore('A 👍', 4)).toBe(2);
    expect([besideField(value, 4), besideField(value, 20), besideField(value, 2)]).toEqual([true, true, false]);
  });

  it('leaves the caret at the end of an undone change', () => {
    expect(changeEnd('Pay now', 'Pay rent now')).toBe('Pay rent'.length);
    expect(changeEnd('Pay rent now', 'Pay now')).toBe('Pay'.length);
  });
});

describe('WordingEditor', () => {
  const setup = (value: string) => {
    const onChange = vi.fn();
    const ref = createRef<WordingHandle>();
    render(<WordingEditor ref={ref} value={value} onChange={onChange} chip={look} label="Rent wording" />);
    return { onChange, ref, root: screen.getByRole('textbox', { name: 'Rent wording' }) };
  };

  it('shows names, never codes', () => {
    const { root } = setup('Pay {{monthly_rent}} now.');
    expect(root.textContent).toBe('Pay Monthly rent now.');
    expect(root.querySelector('[data-field]')?.getAttribute('contenteditable')).toBe('false');
  });

  it('inserts a field at the caret with the spaces it needs', () => {
    const { onChange, ref, root } = setup('Pay now');
    act(() => {
      root.focus();
      selectWording(root, 3);
      // The picker takes focus while the caret stays remembered.
      fireEvent.blur(root);
      ref.current!.insertField('monthly_rent');
    });
    expect(onChange).toHaveBeenLastCalledWith('Pay {{monthly_rent}} now');
  });

  it('pastes plain text and turns codes into fields', () => {
    const { onChange, root } = setup('End.');
    selectWording(root, 0);
    fireEvent.paste(root, {
      clipboardData: { getData: (type: string) => (type === 'text/plain' ? 'Pay {{monthly_rent}}\r\n' : '') },
    });
    expect(onChange).toHaveBeenLastCalledWith('Pay {{monthly_rent}}\nEnd.');
    expect(root.querySelectorAll('[data-field]')).toHaveLength(1);
  });

  it('removes or swaps the field a chip shows', () => {
    const { onChange, ref, root } = setup('Pay {{monthly_rent}} by {{rent_due_day}}.');
    act(() => ref.current!.replaceField(root.querySelectorAll<HTMLElement>('[data-field]')[1], 'end_date'));
    expect(onChange).toHaveBeenLastCalledWith('Pay {{monthly_rent}} by {{end_date}}.');
    act(() => ref.current!.replaceField(root.querySelector<HTMLElement>('[data-field]')!, null));
    expect(onChange).toHaveBeenLastCalledWith('Pay  by {{end_date}}.');
  });
});

describe('PickList', () => {
  it('filters, moves with the arrow keys and offers to make something new', () => {
    const onPick = vi.fn();
    const onCreate = vi.fn();
    render(
      <PickList
        anchor={document.body}
        label="Fields"
        placeholder="Search fields"
        options={[
          { id: 'rent', label: 'Monthly rent', group: 'Rent' },
          { id: 'pro', label: 'Prorated rent', group: 'Rent' },
          { id: 'end', label: 'End date', group: 'Term' },
        ]}
        create={(query) => `New field “${query}”`}
        onPick={onPick}
        onCreate={onCreate}
        onClose={() => undefined}
      />,
    );
    const input = screen.getByRole('combobox', { name: 'Search fields' });
    expect(screen.getAllByRole('option')).toHaveLength(3);
    fireEvent.change(input, { target: { value: 'rent' } });
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Monthly rent', 'Prorated rent', 'New field “rent”',
    ]);
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ id: 'pro' }));
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onCreate).toHaveBeenCalledWith('rent');
  });
});

describe('useHistory', () => {
  it('joins quick edits of one kind and undoes the rest one at a time', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useHistory(''));
    const type = (text: string, key?: string) => act(() => result.current.change(() => text, key));
    type('a', 'typing');
    type('ab', 'typing');
    act(() => vi.advanceTimersByTime(1500));
    type('abc', 'typing');
    type('abc!');
    act(() => result.current.undo());
    expect(result.current.value).toBe('abc');
    act(() => result.current.undo());
    expect(result.current.value).toBe('ab');
    act(() => result.current.undo());
    expect(result.current).toMatchObject({ value: '', canUndo: false, canRedo: true });
    act(() => result.current.redo());
    expect(result.current.value).toBe('ab');
  });
});

describe('useAutosave', () => {
  type Save = (value: string) => Promise<SaveOutcome<string>>;
  const setup = (save: Save) => {
    vi.useFakeTimers();
    return renderHook(({ value }) => useAutosave<string, string>(value, save), { initialProps: { value: 'a' } });
  };
  const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

  it('saves once after a pause, and again if typing went on meanwhile', async () => {
    let finish: (() => void) | undefined;
    const save = vi.fn<Save>(() => new Promise((resolve) => { finish = () => resolve({ ok: true }); }));
    const { result, rerender } = setup(save);
    rerender({ value: 'ab' });
    rerender({ value: 'abc' });
    expect(result.current.status).toBe('waiting');
    await wait(800);
    expect(save.mock.calls).toEqual([['abc']]);
    // Still in flight: the next value waits its turn.
    rerender({ value: 'abcd' });
    await wait(3000);
    expect(save).toHaveBeenCalledTimes(1);
    finish!();
    await wait(0);
    expect(save.mock.calls).toEqual([['abc'], ['abcd']]);
    finish!();
    await wait(0);
    expect(result.current.status).toBe('saved');
  });

  it('saves someone who never pauses', async () => {
    const save = vi.fn<Save>(async () => ({ ok: true }));
    const { rerender } = setup(save);
    for (let n = 0; n < 14; n++) {
      rerender({ value: `a${n}` });
      await wait(500);
    }
    expect(save).toHaveBeenCalled();
  });

  it('keeps the edit when a save fails and tries again when asked or back online', async () => {
    const save = vi.fn<Save>().mockResolvedValueOnce({ error: 'Nope.' }).mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ ok: true });
    const { result, rerender } = setup(save);
    rerender({ value: 'b' });
    await wait(800);
    expect(result.current).toMatchObject({ status: 'failed', error: 'Nope.' });
    await act(async () => { await result.current.flush(); });
    expect(result.current).toMatchObject({ status: 'failed', error: 'Your changes could not be saved.' });
    await act(async () => { window.dispatchEvent(new Event('online')); });
    expect(result.current.status).toBe('saved');
    expect(save.mock.calls).toEqual([['b'], ['b'], ['b']]);
  });

  it('sends nothing after a conflict until someone chooses', async () => {
    const save = vi.fn<Save>().mockResolvedValueOnce({ conflict: 'theirs' }).mockResolvedValue({ ok: true });
    const { result, rerender } = setup(save);
    rerender({ value: 'mine' });
    await wait(800);
    expect(result.current).toMatchObject({ status: 'conflict', conflict: 'theirs' });
    rerender({ value: 'mine again' });
    await wait(6000);
    expect(save).toHaveBeenCalledTimes(1);
    await act(async () => { await result.current.overwrite(); });
    expect(save).toHaveBeenLastCalledWith('mine again');
    expect(result.current).toMatchObject({ status: 'saved', conflict: null });
  });

  it('warns before closing the tab only while something is unsaved, and saves on the way out', async () => {
    const save = vi.fn<Save>(async () => ({ ok: true }));
    const { rerender, unmount } = setup(save);
    const closing = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(closing()).toBe(false);
    rerender({ value: 'b' });
    expect(closing()).toBe(true);
    unmount();
    await wait(0);
    expect(save.mock.calls).toEqual([['b']]);
  });
});
