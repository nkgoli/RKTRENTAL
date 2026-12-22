'use client';

import type { Ref } from 'react';
import { RowMenu } from '@/components/ui';
import {
  ClauseEditor,
  type ClauseEditorEvents,
  type ClauseHandle,
  type ClauseState,
} from '@/components/lease-document/ClauseEditor';
import doc from '@/components/lease-document/document.module.css';
import ws from '@/components/lease-document/workspace.module.css';
import { SETTING_STEP } from '@/lib/lease-create/agreement';
import type { ResolvedTerm } from '@/lib/lease-create/templates';
import { WIZARD_STEPS } from '@/lib/lease-create/types';
import { Glyph } from './icons';

export type LeaseClauseEvents = ClauseEditorEvents & {
  field: (id: string, anchor: Element) => void;
  action: (id: string, action: 'reset' | 'bold' | 'remove') => void;
  step: (step: number) => void;
};

/** One clause of this lease. The template it came from stays as it is. */
export function LeaseClause({
  ref,
  term,
  added,
  on,
  ...state
}: ClauseState & {
  ref?: Ref<ClauseHandle>;
  term: ResolvedTerm;
  /** Written for this lease only. */
  added: boolean;
  on: LeaseClauseEvents;
}) {
  const { id, title, source, bold, edited, changed, required } = term;
  const setting = SETTING_STEP[term.includeWhen];
  const tag = added ? 'Added' : edited ? 'Edited' : changed ? 'Changed' : null;
  return (
    <ClauseEditor
      ref={ref}
      item={{ id, title, body: source, bold }}
      on={on}
      {...state}
      tag={tag && <span className={doc.when}>{tag}</span>}
      tools={
        <>
          <button
            type="button"
            className={ws.tool}
            // Keeps the caret in the wording, where the field will go.
            onPointerDown={(event) => event.preventDefault()}
            onClick={(event) => on.field(id, event.currentTarget)}
          >
            <Glyph name="field" />
            Field
          </button>
          <RowMenu
            label={`More for ${title.trim() || `Clause ${state.number}`}`}
            className={ws.blockMenu}
          >
            {setting !== undefined && !added && (
              <button type="button" onClick={() => on.step(setting)}>
                Change in {WIZARD_STEPS[setting]}
              </button>
            )}
            {edited && !added && (
              <button type="button" onClick={() => on.action(id, 'reset')}>
                Reset wording
              </button>
            )}
            <button
              type="button"
              aria-pressed={Boolean(bold)}
              onClick={() => on.action(id, 'bold')}
            >
              {bold ? 'Regular type' : 'Bold type'}
            </button>
            {(added || (!required && setting === undefined)) && (
              <button type="button" className="danger" onClick={() => on.action(id, 'remove')}>
                Remove
              </button>
            )}
          </RowMenu>
        </>
      }
    />
  );
}
