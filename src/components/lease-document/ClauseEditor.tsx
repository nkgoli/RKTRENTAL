'use client';

import { useImperativeHandle, useRef, type KeyboardEvent, type ReactNode, type Ref } from 'react';
import { cx } from '@/components/ui/cx';
import type { Conflict } from '@/lib/lease-create/conflicts';
import { sourceOf } from '@/lib/lease-create/state-leases';
import { ConflictNote, type ConflictActions } from './Conflicts';
import { SourceLink } from './SourceLink';
import { WordingEditor, type WordingHandle } from './WordingEditor';
import type { ChipLook } from './wording-dom';
import doc from './document.module.css';
import styles from './workspace.module.css';

export type ClauseHandle = {
  focusTitle: () => void;
  wording: () => WordingHandle | null;
  element: () => HTMLElement | null;
};

/** What can happen in any clause; each editor adds its own tools. */
export type ClauseEditorEvents = {
  activate: (id: string) => void;
  change: (id: string, patch: { title?: string; body?: string }) => void;
  slash: (id: string) => void;
  chip: (id: string, key: string, chip: HTMLElement) => void;
  undo: () => void;
  redo: () => void;
  conflict: ConflictActions;
};

export type ClauseState = {
  number: number;
  /** Being edited: its tools show. */
  active: boolean;
  /** What the control in use is about. */
  marked?: boolean;
  titleProblem?: string;
  bodyProblem?: string;
  conflicts?: Conflict[];
  chip: (key: string) => ChipLook;
};

/** One clause, edited where it stands on the page. */
export function ClauseEditor({
  ref,
  item,
  number,
  active,
  marked,
  titleProblem,
  bodyProblem,
  conflicts,
  chip,
  on,
  tag,
  tools,
  onKeyDown,
}: ClauseState & {
  ref?: Ref<ClauseHandle>;
  item: { id: string; title: string; body: string; bold?: boolean };
  on: ClauseEditorEvents;
  /** A few words at the end of the title row, while nobody is editing. */
  tag?: ReactNode;
  tools: ReactNode;
  onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void;
}) {
  const root = useRef<HTMLElement>(null);
  const title = useRef<HTMLInputElement>(null);
  const wording = useRef<WordingHandle>(null);
  useImperativeHandle(ref, () => ({
    focusTitle: () => title.current?.focus(),
    wording: () => wording.current,
    element: () => root.current,
  }));
  const name = item.title.trim() || `Clause ${number}`;
  const source = active ? sourceOf(item.id) : null;
  return (
    <section
      ref={root}
      className={cx(doc.clause, styles.block)}
      data-active={active || undefined}
      data-on={marked || undefined}
      data-clause={item.id}
      aria-label={name}
      onFocusCapture={() => on.activate(item.id)}
      onPointerDownCapture={() => on.activate(item.id)}
      onKeyDown={onKeyDown}
    >
      <div className={cx(doc.clauseHead, styles.blockHead)}>
        <span className={doc.number} aria-hidden="true">
          {number}.
        </span>
        <input
          ref={title}
          className={cx(doc.clauseTitle, styles.titleInput)}
          value={item.title}
          placeholder="Title"
          aria-label={`Title of clause ${number}`}
          aria-invalid={titleProblem ? true : undefined}
          aria-describedby={titleProblem ? `title-problem-${item.id}` : undefined}
          onChange={(event) => on.change(item.id, { title: event.target.value })}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
            event.preventDefault();
            wording.current?.focus('start');
          }}
        />
        {tag && <div className={styles.tag}>{tag}</div>}
        {active && (
          <div className={styles.tools} role="toolbar" aria-label={`${name} tools`}>
            {tools}
          </div>
        )}
      </div>
      <div className={cx(doc.clauseBody, styles.blockBody)} data-bold={item.bold || undefined}>
        {titleProblem && (
          <p className={styles.problem} id={`title-problem-${item.id}`}>
            {titleProblem}
          </p>
        )}
        <WordingEditor
          ref={wording}
          value={item.body}
          label={`${name} wording`}
          placeholder="Wording"
          chip={chip}
          onChange={(body) => on.change(item.id, { body })}
          onSlash={() => on.slash(item.id)}
          onChipClick={(key, element) => on.chip(item.id, key, element)}
          onUndo={on.undo}
          onRedo={on.redo}
          invalid={Boolean(bodyProblem)}
          describedBy={bodyProblem ? `body-problem-${item.id}` : undefined}
        />
        {bodyProblem && (
          <p className={styles.problem} id={`body-problem-${item.id}`}>
            {bodyProblem}
          </p>
        )}
        {source && <SourceLink className={styles.source} {...source} />}
        {conflicts?.map((conflict) => (
          <ConflictNote
            key={conflict.id}
            conflict={conflict}
            itemId={item.id}
            look={chip}
            {...on.conflict}
          />
        ))}
      </div>
    </section>
  );
}
