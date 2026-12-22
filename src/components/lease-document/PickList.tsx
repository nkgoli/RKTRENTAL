'use client';

import { Fragment, useId, useMemo, useState } from 'react';
import type { Hue } from '@/components/art/hues';
import { Glyph } from '@/components/lease-builder/icons';
import { Popover, type Anchor } from './Popover';
import styles from './document.module.css';

export type PickOption = {
  id: string;
  label: string;
  group: string;
  /** Shown at the end of the row, such as the value a field has now. */
  hint?: string;
  /** Extra words a search should match. */
  keywords?: string;
  hue?: Hue;
};

const matches = (option: PickOption, words: string[]) => {
  const text = `${option.label} ${option.group} ${option.keywords ?? ''}`.toLowerCase();
  return words.every((word) => text.includes(word));
};

/** Search, arrow keys and Enter over a short grouped list. Used to add a field or a clause. */
export function PickList({
  anchor,
  label,
  placeholder,
  options,
  first,
  create,
  onPick,
  onCreate,
  onClose,
}: {
  anchor: Anchor;
  label: string;
  placeholder: string;
  options: PickOption[];
  /** An option that stays on top whatever is typed. */
  first?: PickOption;
  /** Label of the row that makes something new from the typed text. */
  create?: (query: string) => string;
  onPick: (option: PickOption) => void;
  onCreate?: (query: string) => void;
  onClose: (escaped: boolean) => void;
}) {
  const id = useId();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const text = query.trim();
  const rows = useMemo(() => {
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    const found = words.length ? options.filter((option) => matches(option, words)) : options;
    // Whole-label matches first, so typing "late fee" and Enter does the expected thing.
    return text
      ? [...found].sort(
          (a, b) =>
            Number(b.label.toLowerCase().startsWith(text.toLowerCase())) -
            Number(a.label.toLowerCase().startsWith(text.toLowerCase())),
        )
      : found;
  }, [options, text]);
  const exact = options.some((option) => option.label.toLowerCase() === text.toLowerCase());
  const entries: (Partial<Pick<PickOption, 'group' | 'hint' | 'hue'>> & {
    key: string;
    label: string;
    run: () => void;
  })[] = [
    ...(first && !text ? [{ key: first.id, label: first.label, run: () => onPick(first) }] : []),
    ...rows.map((option) => ({
      key: option.id,
      label: option.label,
      group: text ? undefined : option.group,
      hint: option.hint,
      hue: option.hue,
      run: () => onPick(option),
    })),
    ...(create && onCreate && text && !exact
      ? [{ key: 'create', label: create(text), run: () => onCreate(text) }]
      : []),
  ];
  const current = Math.min(active, entries.length - 1);

  return (
    <Popover anchor={anchor} label={label} onClose={onClose} className={styles.pick}>
      <div className={styles.pickSearch}>
        <Glyph name="search" />
        <input
          // The list opens to be typed into; focus goes back to the wording when it closes.
          autoFocus
          role="combobox"
          aria-expanded="true"
          aria-controls={`${id}-list`}
          aria-activedescendant={entries.length ? `${id}-${current}` : undefined}
          aria-label={placeholder}
          placeholder={placeholder}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
          onKeyDown={(event) => {
            const last = entries.length - 1;
            const to = {
              ArrowDown: current >= last ? 0 : current + 1,
              ArrowUp: current <= 0 ? last : current - 1,
              Home: 0,
              End: last,
            }[event.key];
            if (to !== undefined && last >= 0 && !(text && /Home|End/.test(event.key))) {
              event.preventDefault();
              setActive(to);
              document.getElementById(`${id}-${to}`)?.scrollIntoView?.({ block: 'nearest' });
            } else if (event.key === 'Enter') {
              event.preventDefault();
              entries[current]?.run();
            } else if (event.key === 'Tab') onClose(true);
          }}
        />
      </div>
      <ul id={`${id}-list`} role="listbox" aria-label={label} className={styles.pickList}>
        {entries.map((entry, index) => (
          <Fragment key={entry.key}>
            {entry.group && entry.group !== entries[index - 1]?.group && (
              <li role="presentation" className={styles.pickGroup}>
                {entry.group}
              </li>
            )}
            <li
              id={`${id}-${index}`}
              role="option"
              aria-selected={index === current}
              className={styles.pickOption}
              onPointerMove={() => setActive(index)}
              // Pointer down would move focus first and close the list.
              onPointerDown={(event) => event.preventDefault()}
              onClick={entry.run}
            >
              {entry.hue && <i data-hue={entry.hue} aria-hidden="true" />}
              <span>{entry.label}</span>
              {entry.hint && <small>{entry.hint}</small>}
            </li>
          </Fragment>
        ))}
        {!entries.length && (
          <li role="presentation" className={styles.pickEmpty}>
            No matches
          </li>
        )}
      </ul>
    </Popover>
  );
}
