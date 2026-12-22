'use client';

import {
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  type ClipboardEvent,
  type Ref,
} from 'react';
import { cx } from '@/components/ui/cx';
import {
  besideField,
  changeEnd,
  paintWording,
  readWording,
  repaintChips,
  selectWording,
  stepAfter,
  stepBefore,
  wordingSelection,
  type ChipLook,
  type WordingSelection,
} from './wording-dom';
import styles from './document.module.css';

/** Keeps fields as fields when wording is copied from one clause to another. */
const CLIPBOARD = 'application/x-lease-wording';

export type WordingHandle = {
  /** `last` puts the caret back where it was. */
  focus: (at?: 'start' | 'end' | 'last') => void;
  /** Puts a field where the caret is, or was before the picker took focus. */
  insertField: (key: string) => void;
  insertText: (text: string) => void;
  /** Swaps the field a chip shows, or removes it. */
  replaceField: (chip: HTMLElement, key: string | null) => void;
  /** Where the caret is on screen, for anything that opens beside it. */
  caretRect: () => DOMRect | null;
};

/**
 * Lease wording edited in place. Text is ordinary editable text; a field is one chip that is
 * selected, moved over and deleted as a whole. `value` is always the stored wording.
 */
export const WordingEditor = memo(function WordingEditor({
  ref,
  value,
  onChange,
  chip,
  label,
  placeholder,
  onSlash,
  onChipClick,
  onUndo,
  onRedo,
  onFocus,
  invalid,
  describedBy,
  className,
}: {
  ref?: Ref<WordingHandle>;
  value: string;
  onChange: (value: string) => void;
  chip: (key: string) => ChipLook;
  label: string;
  placeholder?: string;
  /** "/" at the start of a word. */
  onSlash?: () => void;
  onChipClick?: (key: string, chip: HTMLElement) => void;
  onUndo?: () => void;
  onRedo?: () => void;
  onFocus?: () => void;
  invalid?: boolean;
  describedBy?: string;
  className?: string;
}) {
  const root = useRef<HTMLDivElement>(null);
  /** The wording on screen. Starts out unpainted. */
  const shown = useRef<string | null>(null);
  const caret = useRef<WordingSelection | null>(null);
  const composing = useRef(false);
  const latest = useRef({ onChange, chip, onSlash, onUndo, onRedo });
  useLayoutEffect(() => {
    latest.current = { onChange, chip, onSlash, onUndo, onRedo };
  });

  /** Replaces the selection, or `range`, and leaves the caret after the new text. */
  const replace = useCallback((text: string, range?: WordingSelection) => {
    const el = root.current;
    if (!el) return;
    const current = shown.current ?? '';
    const at = range ??
      wordingSelection(el) ??
      caret.current ?? { start: current.length, end: current.length };
    const next = current.slice(0, at.start) + text + current.slice(at.end);
    shown.current = next;
    paintWording(el, next, latest.current.chip, styles.chip);
    el.focus({ preventScroll: true });
    selectWording(el, at.start + text.length);
    caret.current = { start: at.start + text.length, end: at.start + text.length };
    if (next !== current) latest.current.onChange(next);
  }, []);

  // Paints the first time, and again whenever the wording changes from outside.
  useLayoutEffect(() => {
    const el = root.current;
    if (!el || value === shown.current) return;
    const previous = shown.current;
    shown.current = value;
    paintWording(el, value, latest.current.chip, styles.chip);
    if (previous !== null && el === document.activeElement)
      selectWording(el, changeEnd(previous, value));
  }, [value]);

  useLayoutEffect(() => {
    if (root.current) repaintChips(root.current, chip);
  }, [chip]);

  useImperativeHandle(
    ref,
    () => ({
      focus: (at = 'end') => {
        const el = root.current;
        if (!el) return;
        const { length } = shown.current ?? '';
        const last = caret.current ?? { start: length, end: length };
        el.focus({ preventScroll: true });
        if (at === 'last') selectWording(el, last.start, last.end);
        else selectWording(el, at === 'end' ? length : 0);
      },
      insertField: (key) => {
        const current = shown.current ?? '';
        const at = caret.current ?? { start: current.length, end: current.length };
        // A field dropped against a word still reads as separate words.
        const before = /[\p{L}\p{N},;:]$/u.test(current.slice(0, at.start)) ? ' ' : '';
        const after = /^[\p{L}\p{N}]/u.test(current.slice(at.end)) ? ' ' : '';
        replace(`${before}{{${key}}}${after}`, at);
      },
      insertText: (text) => replace(text, caret.current ?? undefined),
      replaceField: (chipElement, key) => {
        const el = root.current;
        if (!el?.contains(chipElement)) return;
        const index = Array.from(el.childNodes).indexOf(chipElement);
        const range = document.createRange();
        range.setStart(el, 0);
        range.setEnd(el, index);
        const start = readWording(range.cloneContents()).length;
        const end = start + `{{${chipElement.dataset.field}}}`.length;
        replace(key ? `{{${key}}}` : '', { start, end });
      },
      caretRect: () => {
        const selection = document.getSelection();
        if (!selection?.rangeCount || !root.current?.contains(selection.anchorNode)) return null;
        const rect = selection.getRangeAt(0).getBoundingClientRect();
        return rect.width || rect.height ? rect : null;
      },
    }),
    [replace],
  );

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    /** React's onBeforeInput is a different, older event; this one says what the edit is. */
    const beforeInput = (event: InputEvent) => {
      if (composing.current || event.isComposing) return;
      const at = wordingSelection(el);
      const current = shown.current ?? '';
      const take = () => event.preventDefault();
      switch (event.inputType) {
        case 'insertParagraph':
        case 'insertLineBreak':
          take();
          return replace('\n');
        case 'insertFromPaste':
        case 'insertFromDrop':
          // Handled by the paste and drop events, which know where the text came from.
          return take();
        case 'historyUndo':
          take();
          return latest.current.onUndo?.();
        case 'historyRedo':
          take();
          return latest.current.onRedo?.();
        case 'insertText': {
          if (!at) return;
          const startsWord = !at.start || /\s$/.test(current.slice(0, at.start));
          if (event.data === '/' && startsWord && latest.current.onSlash) {
            take();
            caret.current = at;
            return latest.current.onSlash();
          }
          if (at.start !== at.end && event.data) {
            take();
            replace(event.data);
          }
          return;
        }
        case 'deleteContentBackward':
        case 'deleteContentForward':
        case 'deleteByCut': {
          if (!at) return;
          if (at.start !== at.end) {
            take();
            return replace('');
          }
          if (!besideField(current, at.start)) return;
          take();
          const back = event.inputType === 'deleteContentBackward';
          const step = (back ? stepBefore : stepAfter)(current, at.start);
          return replace(
            '',
            back
              ? { start: at.start - step, end: at.start }
              : { start: at.start, end: at.start + step },
          );
        }
        default:
          // Bold, lists and the like have no meaning in lease wording.
          if (event.inputType.startsWith('format')) take();
      }
    };
    el.addEventListener('beforeinput', beforeInput);
    return () => el.removeEventListener('beforeinput', beforeInput);
  }, [replace]);

  /** Copies the selection with its fields intact, and as plain text for anywhere else. */
  const copy = (event: ClipboardEvent<HTMLDivElement>): WordingSelection | null => {
    const at = root.current && wordingSelection(root.current);
    if (!at || at.start === at.end) return null;
    event.preventDefault();
    const text = document.getSelection()?.toString().replaceAll('\u200B', '') ?? '';
    event.clipboardData.setData(CLIPBOARD, (shown.current ?? '').slice(at.start, at.end));
    event.clipboardData.setData('text/plain', text);
    return at;
  };

  const read = () => {
    const el = root.current;
    if (!el) return;
    const next = readWording(el);
    caret.current = wordingSelection(el);
    if (next === shown.current) return;
    shown.current = next;
    onChange(next);
  };

  return (
    <div
      ref={root}
      className={cx(styles.wording, styles.editable, className)}
      contentEditable
      suppressContentEditableWarning
      role="textbox"
      aria-multiline="true"
      aria-label={label}
      aria-invalid={invalid || undefined}
      aria-describedby={describedBy}
      data-placeholder={placeholder}
      data-empty={value ? undefined : ''}
      onFocus={onFocus}
      onBlur={() => {
        if (root.current) caret.current = wordingSelection(root.current) ?? caret.current;
      }}
      onCompositionStart={() => {
        composing.current = true;
      }}
      onCompositionEnd={() => {
        composing.current = false;
        read();
      }}
      onInput={() => {
        if (!composing.current) read();
      }}
      onSelect={() => {
        if (root.current) caret.current = wordingSelection(root.current) ?? caret.current;
      }}
      onClick={(event) => {
        const target = (event.target as HTMLElement).closest<HTMLElement>('[data-field]');
        if (target && root.current?.contains(target))
          onChipClick?.(target.dataset.field!, target);
      }}
      onKeyDown={(event) => {
        const el = root.current;
        if (!el || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        const at = wordingSelection(el);
        const current = shown.current ?? '';
        if (!at || at.start !== at.end || !besideField(current, at.start)) return;
        event.preventDefault();
        const to =
          event.key === 'ArrowLeft'
            ? at.start - stepBefore(current, at.start)
            : at.start + stepAfter(current, at.start);
        selectWording(el, to);
      }}
      onCopy={copy}
      onCut={(event) => {
        const at = copy(event);
        if (at) replace('', at);
      }}
      onPaste={(event) => {
        event.preventDefault();
        const text =
          event.clipboardData.getData(CLIPBOARD) || event.clipboardData.getData('text/plain');
        if (text) replace(text.replace(/\r\n?/g, '\n'));
      }}
      onDrop={(event) => event.preventDefault()}
    />
  );
});
