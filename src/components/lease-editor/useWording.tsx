'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { ConflictActions } from '@/components/lease-document/Conflicts';
import { PickList, type PickOption } from '@/components/lease-document/PickList';
import { Popover, type Anchor } from '@/components/lease-document/Popover';
import { ValueField } from '@/components/lease-document/ValueField';
import { useClauses } from '@/components/lease-document/useClauses';
import type { ChipLook } from '@/components/lease-document/wording-dom';
import ws from '@/components/lease-document/workspace.module.css';
import { useToast } from '@/components/ui';
import type { Agreement } from '@/lib/lease-create/agreement';
import { LEASE_FIELDS, fieldLabel, fieldsIn, knownField } from '@/lib/lease-create/fields';
import {
  addTerm,
  freshTermId,
  removeTerm,
  resetTerm,
  restoreTerm,
  revertTerms,
  setConflictAside,
  setTermValue,
  termSuggestions,
  updateTerm,
  withChargeClause,
  withFieldInTerm,
} from '@/lib/lease-create/lease-edits';
import { changedItem, editRun } from '@/lib/lease-create/template-edits';
import {
  SECTIONS,
  SECTION_TITLES,
  type ResolvedTerm,
  type TemplateSection,
} from '@/lib/lease-create/templates';
import type { WizardDraft } from '@/lib/lease-create/types';
import { VALUE_SOURCES, withLeaseValue } from '@/lib/lease-create/value-sources';
import type { ClauseEvents } from './Clause';
import { valueInput } from './values';

export type Change = (recipe: (current: WizardDraft) => WizardDraft, key?: string) => void;

type Picking =
  | { kind: 'field'; id: string; anchor: Anchor }
  /** Without a section it offers the clauses of all of them. */
  | { kind: 'clause'; section: TemplateSection | null; anchor: Anchor };

const asItems = (terms: ResolvedTerm[]) => ({
  items: terms
    .filter((term) => term.included)
    .map(({ id, title, source, includeWhen, bold }) => ({
      id,
      title,
      body: source,
      includeWhen,
      bold,
    })),
});

/** Everything that can be done to the lease's wording, from the paper and from the terms beside it. */
export function useWording({
  draft,
  agreement,
  change,
  undo,
  redo,
  read,
  onPaper,
  onValue,
}: {
  draft: WizardDraft;
  agreement: Agreement | null;
  change: Change;
  undo: () => void;
  redo: () => void;
  read: (key: string) => ChipLook;
  /** Shows the paper, where only one side fits on the screen. */
  onPaper: () => void;
  /** To the control that sets a value or a condition. False when there is none. */
  onValue: (token: string) => boolean;
}) {
  const toast = useToast();
  const clauses = useClauses();
  const { setActive, handle, scrollTo, afterEdit, focusClause } = clauses;
  const [picking, pick] = useState<Picking | null>(null);
  /** A value that is changed where it stands. */
  const [chip, setChip] = useState<{ id: string; key: string; element: HTMLElement } | null>(null);
  const terms = useMemo(() => agreement?.terms ?? [], [agreement]);
  const newest = useRef({ draft, agreement });
  useLayoutEffect(() => {
    newest.current = { draft, agreement };
  });

  const seek = useCallback(
    (id: string, part: 'title' | 'start' | 'end') => {
      onPaper();
      focusClause(id, part);
    },
    [onPaper, focusClause],
  );

  /** Undo and redo can change something out of sight. */
  const travelled = useRef(false);
  const last = useRef(terms);
  useEffect(() => {
    if (travelled.current) {
      const id = changedItem(asItems(last.current), asItems(terms));
      if (id) scrollTo(id, 'nearest');
    }
    travelled.current = false;
    last.current = terms;
  }, [terms, scrollTo]);
  const back = useCallback(() => {
    travelled.current = true;
    undo();
  }, [undo]);
  const forward = useCallback(() => {
    travelled.current = true;
    redo();
  }, [redo]);

  const remove = useCallback(
    (id: string) => {
      const { draft: before, agreement: was } = newest.current;
      const shown = was?.terms.filter((term) => term.included) ?? [];
      const at = shown.findIndex((term) => term.id === id);
      const beside = shown[at + 1] ?? shown[at - 1];
      const after = removeTerm(before, id);
      if (beside) afterEdit(() => handle(beside.id)?.focusTitle());
      change((current) => removeTerm(current, id));
      toast.push({
        tone: 'info',
        message: `${shown[at]?.title.trim() || 'Clause'} removed`,
        action: {
          label: 'Undo',
          onClick: () => {
            seek(id, 'title');
            change((current) => revertTerms(current, before, after));
          },
        },
      });
    },
    [afterEdit, change, handle, seek, toast],
  );

  const conflictActions = useMemo<ConflictActions>(
    () => ({
      onGo: (id) => seek(id, 'end'),
      onIgnore: (conflict) => change((current) => setConflictAside(current, conflict)),
      onUseField: (conflict, id) => {
        const { draft: now, agreement: lease } = newest.current;
        const next = lease && withFieldInTerm(now, lease, id, conflict.subject);
        if (next) change(() => next);
        else seek(id, 'end');
      },
      onAddClause: (conflict) => {
        const { draft: now, agreement: lease } = newest.current;
        const added = lease && conflict.field && withChargeClause(now, lease, conflict.field);
        if (!added) return;
        seek(added.id, 'end');
        change(() => added.draft);
      },
    }),
    [change, seek],
  );

  const on = useMemo<ClauseEvents>(() => {
    const termOf = (id: string) => newest.current.agreement?.terms.find((term) => term.id === id);
    return {
      activate: setActive,
      change: (id, patch) => {
        const term = termOf(id);
        const [[part, next]] = Object.entries(patch) as ['title' | 'body', string][];
        const run = editRun((part === 'title' ? term?.title : term?.source) ?? '', next);
        change(
          (current) => updateTerm(current, id, patch),
          run ? `${id}:${part}:${run}` : undefined,
        );
      },
      field: (id, anchor) => pick({ kind: 'field', id, anchor }),
      slash: (id) => {
        const clause = handle(id);
        const anchor = clause?.wording()?.caretRect() ?? clause?.element();
        if (anchor) pick({ kind: 'field', id, anchor });
      },
      chip: (id, key, element) => {
        if (!(VALUE_SOURCES[key] && onValue(key))) setChip({ id, key, element });
      },
      action: (id, action) => {
        if (action === 'remove') remove(id);
        if (action === 'reset') change((current) => resetTerm(current, id));
        if (action === 'bold')
          change((current) => updateTerm(current, id, { bold: !termOf(id)?.bold }));
      },
      setting: (condition) => void onValue(condition),
      undo: back,
      redo: forward,
      conflict: conflictActions,
    };
  }, [back, change, conflictActions, forward, handle, onValue, remove, setActive]);

  /** A new clause: one that is ready, one that was taken out, or an empty one. */
  const add = (section: TemplateSection, picked?: string, title = '') => {
    pick(null);
    onPaper();
    const ready = agreement
      ? termSuggestions(draft, agreement, section).find((entry) => entry.id === picked)
      : undefined;
    if (ready?.removed) {
      focusClause(ready.id, 'start');
      return change((current) => restoreTerm(current, ready.id));
    }
    const id = freshTermId(draft, ready?.id);
    focusClause(id, ready || title ? 'start' : 'title');
    change((current) => addTerm(current, { section, title, body: '', ...ready, id }));
  };

  /* ---------- What opens over the paper ---------- */

  const fieldOptions = (): PickOption[] => {
    const labels = draft.template?.labels ?? {};
    const used = new Set(terms.flatMap((term) => fieldsIn(term.source)));
    const own = [...new Set([...Object.keys(labels), ...used])].filter((key) => !knownField(key));
    const option = (id: string, label: string, group: string) => {
      const { text, tone } = read(id);
      return { id, label, group, hint: tone === 'blank' ? undefined : text };
    };
    return [
      ...own.map((key) => option(key, fieldLabel(key, labels), 'Your fields')),
      ...LEASE_FIELDS.filter((field) => !field.legacy || used.has(field.key)).map((field) =>
        option(field.key, field.label, field.group),
      ),
    ];
  };

  function closePicker(escaped: boolean) {
    const open = picking;
    pick(null);
    if (!escaped || !open) return;
    if (open.kind === 'field') handle(open.id)?.wording()?.focus('last');
    else if (open.anchor instanceof HTMLElement) open.anchor.focus();
  }
  const closeChip = () => {
    setChip(null);
    if (chip) handle(chip.id)?.wording()?.focus('last');
  };

  let open: ReactNode = null;
  if (picking?.kind === 'field')
    open = (
      <PickList
        key="field"
        anchor={picking.anchor}
        label="Fields"
        placeholder="Search fields"
        options={fieldOptions()}
        onPick={(option) => {
          const wording = handle(picking.id)?.wording();
          pick(null);
          wording?.insertField(option.id);
        }}
        onClose={closePicker}
      />
    );
  else if (picking && agreement) {
    const { section, anchor } = picking;
    const offered = (section ? [section] : SECTIONS).flatMap((one) =>
      termSuggestions(draft, agreement, one).map((term) => ({ ...term, section: one })),
    );
    open = (
      <PickList
        key="clause"
        anchor={anchor}
        label={section ? SECTION_TITLES[section] : 'Clauses'}
        placeholder="Search or name a new one"
        first={section ? { id: 'blank', label: 'Blank', group: '' } : undefined}
        options={offered.map((term) => ({
          id: term.id,
          label: term.title,
          group: section ? term.group : SECTION_TITLES[term.section],
          keywords: term.body,
        }))}
        create={(query) => `New “${query}”`}
        onPick={({ id }) =>
          add(section ?? offered.find((term) => term.id === id)?.section ?? 'CLAUSE', id)
        }
        onCreate={(query) => add(section ?? 'CLAUSE', undefined, query)}
        onClose={closePicker}
      />
    );
  }
  const label = chip && fieldLabel(chip.key, draft.template?.labels);
  const pickers = (
    <>
      {open}
      {chip && label && (
        <Popover
          anchor={chip.element}
          label={label}
          className={ws.chipCard}
          onClose={(escaped) => (escaped ? closeChip() : setChip(null))}
        >
          {withLeaseValue(draft, chip.key, '') ? (
            <ValueField
              {...valueInput(draft, chip.key)}
              autoFocus
              onChange={(value) =>
                change((current) => setTermValue(current, chip.key, value), `value:${chip.key}`)
              }
              onDone={closeChip}
            />
          ) : (
            <>
              <strong>{label}</strong>
              <p className={ws.chipValue}>{read(chip.key).text}</p>
            </>
          )}
        </Popover>
      )}
    </>
  );
  return { clauses, on, conflictActions, add, pick, back, forward, pickers };
}

export type Wording = ReturnType<typeof useWording>;
