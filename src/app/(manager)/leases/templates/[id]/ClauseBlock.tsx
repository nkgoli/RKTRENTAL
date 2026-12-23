'use client';

import { memo, type Ref } from 'react';
import { RowMenu } from '@/components/ui';
import { Glyph } from '@/components/lease-builder/icons';
import {
  ClauseEditor,
  type ClauseEditorEvents,
  type ClauseHandle,
  type ClauseState,
} from '@/components/lease-document/ClauseEditor';
import { ConditionTag } from '@/components/lease-document/TemplateSheet';
import ws from '@/components/lease-document/workspace.module.css';
import type { ContentProblem } from '@/lib/lease-create/template-content';
import {
  CONDITION_LABELS,
  type IncludeWhen,
  type TemplateItem,
} from '@/lib/lease-create/templates';
import styles from './template-editor.module.css';

const CONDITION_GROUPS: [string, IncludeWhen[]][] = [
  ['Term', ['FIXED_TERM', 'MONTH_TO_MONTH', 'AUTO_RENEW', 'NO_AUTO_RENEW']],
  [
    'Money',
    [
      'SECURITY_DEPOSIT',
      'PRORATED',
      'RENT_STARTS_LATER',
      'PRORATED_END',
      'PRORATED_MOVE_OUT',
      'LATE_FEE',
      'RETURNED_FEE',
      'MOVE_IN_FEE',
      'KEY_FEE',
    ],
  ],
  ['Pets', ['PETS_ALLOWED', 'NO_PETS', 'PET_DEPOSIT']],
  [
    'Home',
    [
      'MULTI_UNIT',
      'SINGLE_FAMILY',
      'ASSIGNED_PARKING',
      'APPLIANCES',
      'BALCONY_PATIO',
      'SHARED_LAUNDRY',
      'FLOOD_ZONE',
      'PRE_1978',
    ],
  ],
  ['Utilities and contact', ['TENANT_UTILITIES', 'LANDLORD_UTILITIES', 'LANDLORD_PHONE']],
];

export type ClauseAction = 'up' | 'down' | 'add' | 'duplicate' | 'bold' | 'required' | 'delete';
export type ClauseEvents = Omit<ClauseEditorEvents, 'change'> & {
  change: (
    id: string,
    patch: Partial<Pick<TemplateItem, 'title' | 'body' | 'includeWhen'>>,
  ) => void;
  field: (id: string, anchor: Element) => void;
  action: (id: string, action: ClauseAction) => void;
};

export const problemFor = (problems: ContentProblem[], id: string, part: 'title' | 'body') =>
  problems.find((problem) => problem.itemId === id && problem.part === part)?.message;

/** A clause of a template, with when it applies and where it stands. */
export const ClauseBlock = memo(function ClauseBlock({
  ref,
  item,
  first,
  last,
  on,
  ...state
}: ClauseState & {
  ref?: Ref<ClauseHandle>;
  item: TemplateItem;
  first: boolean;
  last: boolean;
  on: ClauseEvents;
}) {
  return (
    <ClauseEditor
      ref={ref}
      item={item}
      on={on}
      {...state}
      tag={<ConditionTag condition={item.includeWhen} />}
      onKeyDown={(event) => {
        if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
        event.preventDefault();
        on.action(item.id, event.key === 'ArrowUp' ? 'up' : 'down');
      }}
      tools={
        <>
          <button
            type="button"
            className={ws.tool}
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
          <RowMenu
            label={`More for ${item.title.trim() || `Clause ${state.number}`}`}
            className={ws.blockMenu}
          >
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
        </>
      }
    />
  );
});
