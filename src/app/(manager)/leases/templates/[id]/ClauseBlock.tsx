'use client';

import { memo, useImperativeHandle, useRef, type Ref } from 'react';
import { RowMenu, cx } from '@/components/ui';
import { Glyph } from '@/components/lease-builder/icons';
import { ConflictNote, type ConflictActions } from '@/components/lease-document/Conflicts';
import { ConditionTag } from '@/components/lease-document/TemplateSheet';
import { WordingEditor, type WordingHandle } from '@/components/lease-document/WordingEditor';
import type { ChipLook } from '@/components/lease-document/wording-dom';
import doc from '@/components/lease-document/document.module.css';
import type { Conflict } from '@/lib/lease-create/conflicts';
import type { ContentProblem } from '@/lib/lease-create/template-content';
import { sourceOf } from '@/lib/lease-create/state-leases';
import {
  CONDITION_LABELS,
  type IncludeWhen,
  type TemplateItem,
} from '@/lib/lease-create/templates';
import { SourceLink } from './SourceLink';
import styles from './template-editor.module.css';

const CONDITION_GROUPS: [string, IncludeWhen[]][] = [
  ['Term', ['FIXED_TERM', 'MONTH_TO_MONTH', 'AUTO_RENEW', 'NO_AUTO_RENEW']],
  ['Money', ['SECURITY_DEPOSIT', 'PRORATED', 'RENT_STARTS_LATER', 'LATE_FEE', 'RETURNED_FEE', 'MOVE_IN_FEE', 'KEY_FEE']],
  ['Pets', ['PETS_ALLOWED', 'NO_PETS', 'PET_DEPOSIT']],
  ['Home', ['MULTI_UNIT', 'SINGLE_FAMILY', 'ASSIGNED_PARKING', 'APPLIANCES', 'BALCONY_PATIO', 'SHARED_LAUNDRY', 'FLOOD_ZONE', 'PRE_1978']],
  ['Utilities and contact', ['TENANT_UTILITIES', 'LANDLORD_UTILITIES', 'LANDLORD_PHONE']],
];

export type ClauseHandle = {
  focusTitle: () => void;
  wording: () => WordingHandle | null;
  element: () => HTMLElement | null;
};
export type ClauseAction = 'up' | 'down' | 'add' | 'duplicate' | 'bold' | 'required' | 'delete';

type Props = {
  ref?: Ref<ClauseHandle>;
  item: TemplateItem;
  number: number;
  active: boolean;
  first: boolean;
  last: boolean;
  titleProblem?: string;
  bodyProblem?: string;
  conflicts?: Conflict[];
  chip: (key: string) => ChipLook;
  on: ClauseEvents;
};
export type ClauseEvents = {
  activate: (id: string) => void;
  change: (id: string, patch: Partial<Pick<TemplateItem, 'title' | 'body' | 'includeWhen'>>) => void;
  field: (id: string, anchor: Element) => void;
  slash: (id: string) => void;
  chip: (id: string, key: string, chip: HTMLElement) => void;
  action: (id: string, action: ClauseAction) => void;
  undo: () => void;
  redo: () => void;
  conflict: ConflictActions;
};

export const problemFor = (problems: ContentProblem[], id: string, part: 'title' | 'body') =>
  problems.find((problem) => problem.itemId === id && problem.part === part)?.message;

/** One clause, edited where it stands on the page. Its tools appear while it is being edited. */
export const ClauseBlock = memo(function ClauseBlock({
  ref,
  item,
  number,
  active,
  first,
  last,
  titleProblem,
  bodyProblem,
  conflicts,
  chip,
  on,
}: Props) {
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
      data-clause={item.id}
      aria-label={name}
      onFocusCapture={() => on.activate(item.id)}
      onPointerDownCapture={() => on.activate(item.id)}
      onKeyDown={(event) => {
        if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
        event.preventDefault();
        on.action(item.id, event.key === 'ArrowUp' ? 'up' : 'down');
      }}
    >
      <span className={doc.number} aria-hidden="true">
        {number}.
      </span>
      <div className={cx(doc.clauseHead, styles.blockHead)}>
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
        {!active && <ConditionTag condition={item.includeWhen} />}
        {active && (
          <div className={styles.tools} role="toolbar" aria-label={`${name} tools`}>
            <button
              type="button"
              className={styles.tool}
              // Keeps the caret in the wording, where the field will go.
              onPointerDown={(event) => event.preventDefault()}
              onClick={(event) => on.field(item.id, event.currentTarget)}
            >
              <Glyph name="field" />
              Field
            </button>
            <label className={styles.whenSelect}>
              {item.includeWhen !== 'ALWAYS' && <span>If</span>}
              <select
                aria-label="Included when"
                value={item.includeWhen}
                onChange={(event) =>
                  on.change(item.id, { includeWhen: event.target.value as IncludeWhen })
                }
              >
                <option value="ALWAYS">{CONDITION_LABELS.ALWAYS}</option>
                {CONDITION_GROUPS.map(([label, conditions]) => (
                  <optgroup key={label} label={label}>
                    {conditions.map((condition) => (
                      <option key={condition} value={condition}>
                        {CONDITION_LABELS[condition]}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
              <Glyph name="chevron" />
            </label>
            <RowMenu label={`More for ${name}`} className={styles.blockMenu}>
              <button type="button" disabled={first} onClick={() => on.action(item.id, 'up')}>
                Move up
              </button>
              <button type="button" disabled={last} onClick={() => on.action(item.id, 'down')}>
                Move down
              </button>
              <button type="button" onClick={() => on.action(item.id, 'add')}>
                Add clause below
              </button>
              <button type="button" onClick={() => on.action(item.id, 'duplicate')}>
                Duplicate
              </button>
              <button
                type="button"
                aria-pressed={Boolean(item.bold)}
                onClick={() => on.action(item.id, 'bold')}
              >
                {item.bold ? 'Regular type' : 'Bold type'}
              </button>
              <button
                type="button"
                aria-pressed={item.required}
                onClick={() => on.action(item.id, 'required')}
              >
                {item.required ? 'Make optional' : 'Make required'}
              </button>
              <button type="button" className="danger" onClick={() => on.action(item.id, 'delete')}>
                Delete
              </button>
            </RowMenu>
          </div>
        )}
      </div>
      <div className={doc.clauseBody} data-bold={item.bold || undefined}>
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
});
