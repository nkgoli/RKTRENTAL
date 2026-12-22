'use client';

import type { ReactNode } from 'react';
import { Glyph } from '@/components/lease-builder/icons';
import { splitWording } from '@/lib/lease-create/fields';
import type { Conflict, ConflictSide } from '@/lib/lease-create/conflicts';
import { FieldChip } from './TemplateSheet';
import type { ChipLook } from './wording-dom';
import styles from './document.module.css';

export type ConflictActions = {
  onGo: (itemId: string) => void;
  onIgnore: (conflict: Conflict) => void;
  /** Swaps a typed amount for the lease's own field. */
  onUseField: (conflict: Conflict, itemId: string) => void;
  /** Adds the clause that states a charge. */
  onAddClause: (conflict: Conflict) => void;
};

const Says = ({ text, look }: { text: string; look: (key: string) => ChipLook }): ReactNode =>
  splitWording(text).map((part, index) =>
    'text' in part ? part.text : <FieldChip key={index} {...look(part.key)} />,
  );
/** What a clause disagrees with, under its own wording. */
export function ConflictNote({
  conflict,
  itemId,
  look,
  onGo,
  onIgnore,
  onUseField,
}: { conflict: Conflict; itemId: string; look: (key: string) => ChipLook } & Omit<
  ConflictActions,
  'onAddClause'
>) {
  const here = conflict.sides.find((side) => side.itemId === itemId);
  if (!here) return null;
  const others = conflict.sides.filter((side) => side.itemId !== itemId);
  const said = (side: ConflictSide) => (
    <span key={side.itemId ?? 'lease'} className={styles.conflictSide}>
      <Says text={side.says} look={look} />{' '}
      {side.itemId ? (
        <button type="button" onClick={() => onGo(side.itemId!)}>
          {side.title || 'Untitled'}
        </button>
      ) : (
        <span>{side.title}</span>
      )}
    </span>
  );
  return (
    <div className={styles.conflict} role="note" aria-label={`Conflict: ${conflict.subject}`}>
      <Glyph name="alert" />
      <strong>{conflict.subject}</strong>{' '}
      <span className={styles.conflictSide}>
        <Says text={here.says} look={look} /> <span>here</span>
      </span>{' '}
      {others.map(said)}
      <span className={styles.conflictActions}>
        {conflict.typed?.includes(itemId) && (
          <button type="button" onClick={() => onUseField(conflict, itemId)}>
            Use field
          </button>
        )}
        <button type="button" onClick={() => onIgnore(conflict)}>
          Ignore
        </button>
      </span>
    </div>
  );
}

/** Every conflict in the lease, each side a way to its clause. */
export function ConflictList({
  conflicts,
  look,
  children,
  onGo,
  onIgnore,
  onUseField,
  onAddClause,
}: {
  conflicts: Conflict[];
  look: (key: string) => ChipLook;
  children?: ReactNode;
} & ConflictActions) {
  return (
    <div className={styles.conflicts}>
      <ul>
        {conflicts.map((conflict) => {
          const typed = conflict.typed?.[0];
          return (
            <li key={conflict.id}>
              <header>
                <h3>{conflict.subject}</h3>
                {conflict.missing ? (
                  <button type="button" onClick={() => onAddClause(conflict)}>
                    Add clause
                  </button>
                ) : (
                  typed && (
                    <button type="button" onClick={() => onUseField(conflict, typed)}>
                      Use field
                    </button>
                  )
                )}
                <button type="button" onClick={() => onIgnore(conflict)}>
                  Ignore
                </button>
              </header>
              {conflict.missing && <p>Not in the wording</p>}
              {!conflict.missing &&
                conflict.sides.map((side) =>
                  side.itemId ? (
                    <button
                      key={side.itemId}
                      type="button"
                      className={styles.conflictRow}
                      onClick={() => onGo(side.itemId!)}
                    >
                      <span>{side.title || 'Untitled'}</span>
                      <span>
                        <Says text={side.says} look={look} />
                      </span>
                    </button>
                  ) : (
                    <div key="lease" className={styles.conflictRow}>
                      <span>{side.title}</span>
                      <span>
                        <Says text={side.says} look={look} />
                      </span>
                    </div>
                  ),
                )}
            </li>
          );
        })}
      </ul>
      {children && <footer>{children}</footer>}
    </div>
  );
}
