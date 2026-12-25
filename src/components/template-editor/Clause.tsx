'use client';

import { memo, type Ref } from 'react';
import {
  ClauseEditor,
  type ClauseEditorEvents,
  type ClauseHandle,
  type ClauseState,
} from '@/components/lease-document/ClauseEditor';
import { ConditionTag } from '@/components/lease-document/TemplateSheet';
import ws from '@/components/lease-document/workspace.module.css';
import { Icon } from '@/components/shell/Icons';
import { RowMenu } from '@/components/ui';
import {
  CONDITION_LABELS,
  type IncludeWhen,
  type TemplateItem,
} from '@/lib/lease-create/templates';
import styles from './template.module.css';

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

type ClauseAction = 'up' | 'down' | 'add' | 'duplicate' | 'bold' | 'required' | 'delete';
export type ClauseEvents = Omit<ClauseEditorEvents, 'change'> & {
  change: (
    id: string,
    patch: Partial<Pick<TemplateItem, 'title' | 'body' | 'includeWhen'>>,
  ) => void;
  field: (id: string, anchor: Element) => void;
  action: (id: string, action: ClauseAction) => void;
};

/** A clause of a template, with when it applies and where it stands. */
export const Clause = memo(function Clause({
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
  const { id, title, includeWhen, bold, required } = item;
  return (
    <ClauseEditor
      ref={ref}
      item={item}
      on={on}
      {...state}
      tag={<ConditionTag condition={includeWhen} />}
      onKeyDown={(event) => {
        if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
        event.preventDefault();
        on.action(id, event.key === 'ArrowUp' ? 'up' : 'down');
      }}
      tools={
        <>
          <button
            type="button"
            className={ws.tool}
            // Keeps the caret in the wording, where the field will go.
            onPointerDown={(event) => event.preventDefault()}
            onClick={(event) => on.field(id, event.currentTarget)}
          >
            <Icon name="plus" />
            Field
          </button>
          <label className={styles.when}>
            {includeWhen !== 'ALWAYS' && <span>If</span>}
            <select
              aria-label="Included when"
              value={includeWhen}
              onChange={(event) =>
                on.change(id, { includeWhen: event.target.value as IncludeWhen })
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
          </label>
          <RowMenu
            label={`More for ${title.trim() || `Clause ${state.number}`}`}
            className={ws.blockMenu}
          >
            <button type="button" disabled={first} onClick={() => on.action(id, 'up')}>
              Move up
            </button>
            <button type="button" disabled={last} onClick={() => on.action(id, 'down')}>
              Move down
            </button>
            <button type="button" onClick={() => on.action(id, 'add')}>
              Add clause below
            </button>
            <button type="button" onClick={() => on.action(id, 'duplicate')}>
              Duplicate
            </button>
            <button
              type="button"
              aria-pressed={Boolean(bold)}
              onClick={() => on.action(id, 'bold')}
            >
              {bold ? 'Regular type' : 'Bold type'}
            </button>
            <button type="button" aria-pressed={required} onClick={() => on.action(id, 'required')}>
              {required ? 'Make optional' : 'Make required'}
            </button>
            <button type="button" className="danger" onClick={() => on.action(id, 'delete')}>
              Delete
            </button>
          </RowMenu>
        </>
      }
    />
  );
});
