'use client';

import { useMemo, useRef, useState, type DragEvent } from 'react';
import ws from '@/components/lease-document/workspace.module.css';
import look from '@/components/look/look.module.css';
import { Icon } from '@/components/shell/Icons';
import { SearchInput } from '@/components/ui';
import {
  SECTIONS,
  SECTION_TITLES,
  type TemplateItem,
  type TemplateSection,
} from '@/lib/lease-create/templates';
import styles from './template.module.css';

type Entry = Pick<TemplateItem, 'id' | 'section' | 'title' | 'body'>;

/** The lease at a glance: find a clause, go to it and, where that is possible, move or add one. */
export function Contents({
  items,
  current,
  flagged,
  onGo,
  onPlace,
  onMove,
  onAdd,
}: {
  items: Entry[];
  current: string | null;
  /** Clauses with something to fix, or that conflict with another one. */
  flagged?: ReadonlyMap<string, 'bad' | 'warn'>;
  onGo: (id: string) => void;
  /** Dropped at this position in its section. */
  onPlace?: (id: string, index: number) => void;
  /** Moved up or down from the keyboard. */
  onMove?: (id: string, by: number) => void;
  onAdd?: (section: TemplateSection, anchor: Element) => void;
}) {
  const [query, setQuery] = useState('');
  const dragging = useRef<Entry | null>(null);
  const [drop, setDrop] = useState<{ id: string; after: boolean } | null>(null);
  const words = useMemo(() => query.toLowerCase().split(/\s+/).filter(Boolean), [query]);
  const matches = (item: Entry) => {
    const text = `${item.title} ${item.body.replaceAll('_', ' ')}`.toLowerCase();
    return words.every((word) => text.includes(word));
  };
  const over = (event: DragEvent<HTMLLIElement>, item: Entry) => {
    if (!dragging.current || dragging.current.section !== item.section) return;
    event.preventDefault();
    const box = event.currentTarget.getBoundingClientRect();
    const after = event.clientY > box.top + box.height / 2;
    setDrop((value) =>
      value?.id === item.id && value.after === after ? value : { id: item.id, after },
    );
  };
  return (
    <nav className={styles.contents} aria-label="Contents">
      <SearchInput
        value={query}
        aria-label="Search clauses"
        placeholder="Search clauses"
        onChange={(event) => setQuery(event.target.value)}
      />
      {!items.some(matches) && words.length > 0 && <p className={look.mute}>Nothing found</p>}
      {SECTIONS.map((section) => {
        const list = items.filter((item) => item.section === section);
        const shown = list.filter(matches);
        if (!shown.length && (words.length || !onAdd)) return null;
        const title = SECTION_TITLES[section];
        return (
          <section key={section}>
            <header>
              <h3>{title}</h3>
              <span className={look.mute}>{list.length}</span>
              {onAdd && (
                <button
                  type="button"
                  className={look.ghost}
                  aria-label={`Add to ${title.toLowerCase()}`}
                  title="Add"
                  onClick={(event) => onAdd(section, event.currentTarget)}
                >
                  <Icon name="plus" size={18} />
                </button>
              )}
            </header>
            <ol>
              {shown.map((item) => {
                const index = list.indexOf(item);
                return (
                  <li
                    key={item.id}
                    draggable={Boolean(onPlace) && !words.length}
                    data-drop={drop?.id === item.id ? (drop.after ? 'after' : 'before') : undefined}
                    onDragStart={(event) => {
                      dragging.current = item;
                      event.dataTransfer.effectAllowed = 'move';
                      event.dataTransfer.setData('text/plain', item.title);
                    }}
                    onDragOver={(event) => over(event, item)}
                    onDragLeave={(event) => {
                      if (!event.currentTarget.contains(event.relatedTarget as Node | null))
                        setDrop((value) => (value?.id === item.id ? null : value));
                    }}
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
                      onPlace?.(moving.id, to > from ? to - 1 : to);
                      dragging.current = null;
                      setDrop(null);
                    }}
                  >
                    <button
                      type="button"
                      aria-current={current === item.id || undefined}
                      onClick={() => onGo(item.id)}
                      onKeyDown={(event) => {
                        if (!event.altKey || !onMove) return;
                        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
                        event.preventDefault();
                        event.stopPropagation();
                        onMove(item.id, event.key === 'ArrowUp' ? -1 : 1);
                      }}
                    >
                      <span className={look.mute}>{index + 1}</span>
                      <span>{item.title.trim() || 'Untitled'}</span>
                      {flagged?.has(item.id) && (
                        <span className={styles.flag} data-tone={flagged.get(item.id)}>
                          <span className={ws.srOnly}>, needs attention</span>
                        </span>
                      )}
                      {onPlace && <Icon name="grip" size={16} />}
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
