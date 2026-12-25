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
import { cx, useToast } from '@/components/ui';
import { withLeaseField } from '@/lib/lease-create/conflicts';
import { LEASE_FIELDS, fieldLabel, isLeaseField, knownField } from '@/lib/lease-create/fields';
import type { ReadyClause } from '@/lib/lease-create/state-leases';
import {
  LIMITS,
  contentFields,
  newItemId,
  type ContentProblem,
} from '@/lib/lease-create/template-content';
import {
  addReady,
  addUsual,
  changedItem,
  clauseSuggestions,
  clauseWithField,
  duplicateItem,
  editRun,
  fieldFor,
  insertItem,
  moveItem,
  readyIn,
  removeItem,
  setAside,
  setValue,
  updateItem,
  type NewItem,
} from '@/lib/lease-create/template-edits';
import {
  SECTIONS,
  SECTION_TITLES,
  type TemplateContent,
  type TemplateItem,
  type TemplateSection,
} from '@/lib/lease-create/templates';
import type { ClauseEvents } from './Clause';
import { UsualTerm, isUsual, valueInput } from './values';

export type Change = (recipe: (current: TemplateContent) => TemplateContent, key?: string) => void;

type Picking =
  | { kind: 'field'; id: string; anchor: Anchor; replace?: HTMLElement }
  /** Without a section it offers the clauses of all of them. */
  | {
      kind: 'clause';
      section: TemplateSection | null;
      after?: string | null;
      anchor: Anchor;
    };

const blank = (section: TemplateSection, id: string, title = ''): NewItem => ({
  id,
  section,
  title,
  body: '',
  includeWhen: 'ALWAYS',
  required: false,
});

/** The clause a new one goes after to stand where this one did; null for the first place. */
function placeOf(items: TemplateItem[], item: TemplateItem): string | null {
  const siblings = items.filter((other) => other.section === item.section);
  return siblings[siblings.indexOf(item) - 1]?.id ?? null;
}

/** Everything that can be done to a template's wording, from the paper and from beside it. */
export function useWording({
  templateId,
  content,
  problems,
  change,
  undo,
  redo,
  read,
  onPaper,
}: {
  templateId: string;
  content: TemplateContent;
  problems: ContentProblem[];
  change: Change;
  undo: () => void;
  redo: () => void;
  read: (key: string) => ChipLook;
  /** Shows the paper to write on. */
  onPaper: () => void;
}) {
  const toast = useToast();
  const clauses = useClauses();
  const { setActive, setInView, handle, scrollTo, afterEdit, focusClause } = clauses;
  const [picking, pick] = useState<Picking | null>(null);
  /** The value that was clicked. */
  const [chip, setChip] = useState<{ id: string; key: string; element: HTMLElement } | null>(null);
  const newest = useRef(content);
  useLayoutEffect(() => {
    newest.current = content;
  });

  const freshId = useCallback(
    (slug?: string) => {
      const wanted = newItemId(templateId, slug);
      return slug && newest.current.items.some((item) => item.id === wanted)
        ? newItemId(templateId)
        : wanted;
    },
    [templateId],
  );
  const seek = useCallback(
    (id: string, part: 'title' | 'start' | 'end') => {
      onPaper();
      focusClause(id, part);
    },
    [onPaper, focusClause],
  );

  /** Undo and redo can change something out of sight. */
  const travelled = useRef(false);
  const last = useRef(content);
  useEffect(() => {
    if (travelled.current) {
      const id = changedItem(last.current, content);
      if (id) scrollTo(id, 'nearest');
    }
    travelled.current = false;
    last.current = content;
  }, [content, scrollTo]);
  const back = useCallback(() => {
    travelled.current = true;
    undo();
  }, [undo]);
  const forward = useCallback(() => {
    travelled.current = true;
    redo();
  }, [redo]);

  const place = useCallback(
    (id: string, recipe: (current: TemplateContent) => TemplateContent) => {
      // Moving a clause on the page drops focus from it, so give it back.
      const focused = document.activeElement as HTMLElement | null;
      afterEdit(() => {
        if (focused?.isConnected && document.activeElement !== focused) {
          if (focused.isContentEditable) handle(id)?.wording()?.focus('last');
          else focused.focus({ preventScroll: true });
        }
        scrollTo(id, 'nearest');
      });
      change(recipe);
    },
    [afterEdit, change, handle, scrollTo],
  );

  const remove = useCallback(
    (id: string) => {
      const { items } = newest.current;
      const gone = items.find((item) => item.id === id);
      if (!gone) return;
      const siblings = items.filter((item) => item.section === gone.section);
      const at = siblings.indexOf(gone);
      const before = placeOf(items, gone);
      const next = siblings[at + 1]?.id ?? before;
      if (next) afterEdit(() => handle(next)?.focusTitle());
      change((current) => removeItem(current, id));
      toast.push({
        tone: 'info',
        message: `${gone.title.trim() || 'Clause'} deleted`,
        action: {
          label: 'Undo',
          onClick: () => {
            seek(id, 'title');
            change((current) => insertItem(current, gone, before));
          },
        },
      });
    },
    [afterEdit, change, handle, seek, toast],
  );

  const conflictActions = useMemo<ConflictActions>(
    () => ({
      onGo: (id) => seek(id, 'end'),
      onIgnore: (conflict) => change((current) => setAside(current, conflict.id)),
      onUseField: (conflict, id) => {
        const item = newest.current.items.find((entry) => entry.id === id);
        const body = item && withLeaseField(item.title, item.body, conflict.subject);
        if (body) change((current) => updateItem(current, id, { body }));
        // Not a plain swap, so show where to make it.
        else seek(id, 'end');
      },
      onAddClause: (conflict) => {
        const ready = conflict.field && clauseWithField(conflict.field);
        if (!ready) return;
        const item = { ...ready, id: freshId(ready.id) };
        seek(item.id, 'end');
        change((current) => insertItem(current, item));
      },
    }),
    [change, freshId, seek],
  );

  const on = useMemo<ClauseEvents>(() => {
    const itemOf = (id: string) => newest.current.items.find((item) => item.id === id);
    return {
      activate: (id) => {
        setActive(id);
        setInView(id);
      },
      change: (id, patch) => {
        const [[part, next]] = Object.entries(patch) as [keyof typeof patch, string][];
        const run = part === 'includeWhen' ? null : editRun(itemOf(id)?.[part] ?? '', next);
        change(
          (current) => updateItem(current, id, patch),
          run ? `${id}:${part}:${run}` : undefined,
        );
      },
      field: (id, anchor) => pick({ kind: 'field', id, anchor }),
      slash: (id) => {
        const clause = handle(id);
        const anchor = clause?.wording()?.caretRect() ?? clause?.element();
        if (anchor) pick({ kind: 'field', id, anchor });
      },
      chip: (id, key, element) => setChip({ id, key, element }),
      action: (id, action) => {
        const item = itemOf(id);
        if (!item) return;
        if (action === 'up') place(id, (current) => moveItem(current, id, -1));
        if (action === 'down') place(id, (current) => moveItem(current, id, 1));
        if (action === 'bold')
          change((current) => updateItem(current, id, { bold: item.bold ? undefined : true }));
        if (action === 'required')
          change((current) => updateItem(current, id, { required: !item.required }));
        if (action === 'delete') remove(id);
        if (action === 'duplicate') {
          const copy = freshId();
          focusClause(copy, 'title');
          change((current) => duplicateItem(current, id, copy));
        }
        const anchor = handle(id)?.element();
        if (action === 'add' && anchor)
          pick({ kind: 'clause', section: item.section, after: id, anchor });
      },
      undo: back,
      redo: forward,
      conflict: conflictActions,
    };
  }, [
    back,
    change,
    conflictActions,
    focusClause,
    forward,
    freshId,
    handle,
    place,
    remove,
    setActive,
    setInView,
  ]);

  const add = (item: ReadyClause, after: string | null | undefined, part: 'title' | 'start') => {
    pick(null);
    seek(item.id, part);
    change((current) => addReady(current, item, after));
  };

  /** What was switched off, to come back as it was. */
  const [kept] = useState(() => new Map<string, { item: TemplateItem; after: string | null }>());
  /** Ready-made clauses, taken out of the wording or put into it. */
  function put(slugs: readonly string[], wanted: boolean) {
    const { items } = newest.current;
    const missing = slugs.filter((slug) => !readyIn(items, slug));
    if (wanted) {
      const added = missing.map((slug) => ({ slug, id: freshId(slug), was: kept.get(slug) }));
      return change((current) =>
        added.reduce(
          (next, { slug, id, was }) =>
            was ? insertItem(next, was.item, was.after) : addUsual(next, slug, id),
          current,
        ),
      );
    }
    for (const slug of slugs) {
      const item = readyIn(items, slug);
      if (item) kept.set(slug, { item, after: placeOf(items, item) });
    }
    change((current) =>
      slugs.reduce((next, slug) => removeItem(next, readyIn(next.items, slug)?.id ?? ''), current),
    );
  }

  /* ---------- What opens over the page ---------- */

  const { values, labels } = content;

  const fieldOptions = (): PickOption[] => {
    const used = contentFields(content);
    const own = [...new Set([...Object.keys(labels), ...used])].filter((key) => !knownField(key));
    const option = (id: string, label: string, group: string) => {
      const { text, tone } = read(id);
      return { id, label, group, hint: tone === 'blank' ? undefined : text };
    };
    return [
      ...own.map((key) => option(key, fieldLabel(key, labels), 'Your fields')),
      ...LEASE_FIELDS.filter((field) => !field.legacy || used.includes(field.key)).map((field) =>
        option(field.key, field.label, field.group),
      ),
    ];
  };

  function putField(key: string) {
    if (picking?.kind !== 'field') return;
    const wording = handle(picking.id)?.wording();
    pick(null);
    if (picking.replace) wording?.replaceField(picking.replace, key);
    else wording?.insertField(key);
  }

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
        create={(query) => `New field “${query}”`}
        onPick={(option) => putField(option.id)}
        onCreate={(query) => {
          const made = fieldFor(newest.current, query);
          if (!made) return;
          change((current) => fieldFor(current, query)?.content ?? current);
          putField(made.key);
        }}
        onClose={closePicker}
      />
    );
  else if (picking) {
    const { section, after, anchor } = picking;
    const offered = (section ? [section] : SECTIONS).flatMap((one) =>
      clauseSuggestions(content, one),
    );
    open = (
      <PickList
        key="clause"
        anchor={anchor}
        label={section ? SECTION_TITLES[section] : 'Clauses'}
        placeholder="Search or name a new one"
        first={section ? { id: 'blank', label: 'Blank', group: '' } : undefined}
        options={offered.map((item) => ({
          id: item.id,
          label: item.title,
          group: section ? item.group : SECTION_TITLES[item.section],
          keywords: item.body,
        }))}
        create={(query) => `New “${query}”`}
        onPick={({ id }) => {
          const ready = offered.find((item) => item.id === id);
          if (!ready) return add(blank(section ?? 'CLAUSE', freshId()), after, 'title');
          add({ ...ready, id: freshId(ready.id) }, after, 'start');
        }}
        onCreate={(query) => add(blank(section ?? 'CLAUSE', freshId(), query), after, 'start')}
        onClose={closePicker}
      />
    );
  }

  const label = chip && fieldLabel(chip.key, labels);
  const own = chip && !knownField(chip.key);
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
          {isUsual(chip.key) ? (
            <UsualTerm
              field={chip.key}
              content={content}
              change={change}
              problems={problems}
              autoFocus
              onDone={closeChip}
            />
          ) : isLeaseField(chip.key) ? (
            <strong>{label}</strong>
          ) : (
            <>
              {own && (
                <div className={ws.value}>
                  <label htmlFor="field-name">Field</label>
                  <input
                    id="field-name"
                    className={ws.control}
                    value={labels[chip.key] ?? label}
                    maxLength={LIMITS.label}
                    onChange={(event) =>
                      change(
                        (current) => ({
                          ...current,
                          labels: { ...current.labels, [chip.key]: event.target.value },
                        }),
                        `label:${chip.key}`,
                      )
                    }
                  />
                </div>
              )}
              <ValueField
                {...valueInput(content, chip.key)}
                label={own ? 'Value' : label}
                value={values[chip.key] ?? ''}
                autoFocus
                onChange={(value) =>
                  change((current) => setValue(current, chip.key, value), `value:${chip.key}`)
                }
                onDone={closeChip}
              />
            </>
          )}
          <footer>
            <button
              type="button"
              className={ws.textButton}
              onClick={() => {
                setChip(null);
                const { id, element } = chip;
                pick({ kind: 'field', id, anchor: element, replace: element });
              }}
            >
              Change field
            </button>
            <button
              type="button"
              className={cx(ws.textButton, ws.danger)}
              onClick={() => {
                setChip(null);
                handle(chip.id)?.wording()?.replaceField(chip.element, null);
              }}
            >
              Remove
            </button>
          </footer>
        </Popover>
      )}
    </>
  );

  return {
    clauses,
    on,
    conflictActions,
    /** A new clause without a title. */
    addBlank: () => add(blank('CLAUSE', freshId()), undefined, 'title'),
    pick,
    place,
    put,
    freshId,
    seek,
    back,
    forward,
    /** Closes what is open over the page. */
    dismiss: () => {
      pick(null);
      setChip(null);
    },
    pickers,
  };
}

export type Wording = ReturnType<typeof useWording>;
