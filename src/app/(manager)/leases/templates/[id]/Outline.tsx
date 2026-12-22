'use client';

import { useMemo, useRef, useState, type DragEvent } from 'react';
import { cx } from '@/components/ui';
import { Glyph } from '@/components/lease-builder/icons';
import { SECTION_TITLES } from '@/components/lease-document/Sheet';
import { SECTIONS, type TemplateItem, type TemplateSection } from '@/lib/lease-create/templates';
import styles from './template-editor.module.css';

/** The lease at a glance: find a clause, jump to it, drag it somewhere else, or add one. */
export function Outline({
  items,
  current,
  flagged,
  readOnly,
  onGo,
  onPlace,
  onMove,
  onAdd,
}: {
  items: TemplateItem[];
  current: string | null;
  /** Clauses with something to fix, or that conflict with another one. */
  flagged: ReadonlyMap<string, 'bad' | 'warn'>;
  /** Only finds and jumps to clauses. */
  readOnly?: boolean;
  onGo: (id: string) => void;
  onPlace: (id: string, index: number) => void;
  onMove: (id: string, by: number) => void;
  onAdd: (section: TemplateSection, anchor: Element) => void;
}) {
  const [query, setQuery] = useState('');
  const dragging = useRef<TemplateItem | null>(null);
  const [drop, setDrop] = useState<{ id: string; after: boolean } | null>(null);
  const words = useMemo(() => query.toLowerCase().split(/\s+/).filter(Boolean), [query]);
  const matches = (item: TemplateItem) => {
    const text = `${item.title} ${item.body.replaceAll('_', ' ')}`.toLowerCase();
    return words.every((word) => text.includes(word));
  };
  const over = (event: DragEvent<HTMLLIElement>, item: TemplateItem) => {
    if (!dragging.current || dragging.current.section !== item.section) return;
    event.preventDefault();
    const box = event.currentTarget.getBoundingClientRect();
    const after = event.clientY > box.top + box.height / 2;
    setDrop((value) => (value?.id === item.id && value.after === after ? value : { id: item.id, after }));
  };
  const found = items.some(matches);
  return (
    <nav className={styles.outline} aria-label="Outline">
      <div className={styles.outlineSearch}>
        <Glyph name="search" />
        <input
          type="search"
          value={query}
          aria-label="Search clauses"
          placeholder="Search"
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      {!found && words.length > 0 && <p className={styles.outlineEmpty}>No matches</p>}
      {SECTIONS.map((section) => {
        const list = items.filter((item) => item.section === section);
        const shown = list.filter(matches);
        if (!shown.length && (words.length || readOnly)) return null;
        return (
          <section key={section}>
            <header className={styles.outlineHead}>
              <h2>{SECTION_TITLES[section]}</h2>
              <span>{list.length}</span>
              {!readOnly && (
                <button
                  type="button"
                  className={styles.outlineAdd}
                  aria-label={`Add to ${SECTION_TITLES[section].toLowerCase()}`}
                  title="Add"
                  onClick={(event) => onAdd(section, event.currentTarget)}
                >
                  <Glyph name="plus" />
                </button>
              )}
            </header>
            <ol className={styles.outlineList}>
              {shown.map((item) => {
                const index = list.indexOf(item);
                return (
                  <li
                    key={item.id}
                    draggable={!readOnly && !words.length}
                    data-drop={drop?.id === item.id ? (drop.after ? 'after' : 'before') : undefined}
                    onDragStart={(event) => {
                      dragging.current = item;
                      event.dataTransfer.effectAllowed = 'move';
                      event.dataTransfer.setData('text/plain', item.title);
                    }}
                    onDragOver={(event) => over(event, item)}
                    onDragLeave={() => setDrop((value) => (value?.id === item.id ? null : value))}
                    onDragEnd={() => {
                      dragging.current = null;
                      setDrop(null);
                    }}
                    onDrop={(event) => {
                      event.preventDefault();
                      const moving = dragging.current;
                      if (!moving || !drop || moving.section !== item.section) return;
                      const from = list.findIndex((entry) => entry.id === moving.id);
                      const to = index + (drop.after ? 1 : 0);
                      onPlace(moving.id, to > from ? to - 1 : to);
                      dragging.current = null;
                      setDrop(null);
                    }}
                  >
                    <button
                      type="button"
                      className={cx(styles.outlineRow, current === item.id && styles.outlineCurrent)}
                      aria-current={current === item.id || undefined}
                      onClick={() => onGo(item.id)}
                      onKeyDown={(event) => {
                        if (!event.altKey || readOnly) return;
                        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
                        event.preventDefault();
                        event.stopPropagation();
                        onMove(item.id, event.key === 'ArrowUp' ? -1 : 1);
                      }}
                    >
                      <span className={styles.outlineNumber}>{index + 1}</span>
                      <span className={styles.outlineTitle}>{item.title.trim() || 'Untitled'}</span>
                      {flagged.has(item.id) && (
                        <span className={styles.outlineFlag} data-tone={flagged.get(item.id)}>
                          <span className={styles.srOnly}>, needs attention</span>
                        </span>
                      )}
                      {!readOnly && <Glyph name="grip" className={styles.grip} />}
                    </button>
                  </li>
                );
              })}
            </ol>
          </section>
        );
      })}
    </nav>
  );
}
