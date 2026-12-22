'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { ConfirmDialog, Dialog, cx, useToast } from '@/components/ui';
import { Glyph } from '@/components/lease-builder/icons';
import { useBuilderShell } from '@/components/lease-builder/useBuilderShell';
import { ConflictList, type ConflictActions } from '@/components/lease-document/Conflicts';
import { PickList, type PickOption } from '@/components/lease-document/PickList';
import { Popover, type Anchor } from '@/components/lease-document/Popover';
import { SECTION_TITLES, Sheet, SheetSection } from '@/components/lease-document/Sheet';
import { TemplateSheet, chipLook } from '@/components/lease-document/TemplateSheet';
import { useAutosave, type SaveOutcome } from '@/components/lease-document/useAutosave';
import { useHistory } from '@/components/lease-document/useHistory';
import { useMedia } from '@/components/lease-document/useMedia';
import { templateConflicts, withLeaseField, type Conflict } from '@/lib/lease-create/conflicts';
import {
  LEASE_FIELDS,
  LOCAL_RULE_KEYS,
  fieldLabel,
  isLeaseField,
  knownField,
} from '@/lib/lease-create/fields';
import { SAMPLE_CONDITIONS } from '@/lib/lease-create/preview';
import { applyState, stateLaw, type LocalField, type ReadyClause } from '@/lib/lease-create/state-leases';
import {
  LIMITS,
  contentFields,
  contentProblems,
  newItemId,
  sameContent,
  type ContentProblem,
} from '@/lib/lease-create/template-content';
import {
  addReady,
  changedItem,
  clauseSuggestions,
  clauseWithField,
  duplicateItem,
  editRun,
  fieldFor,
  hasOldPartyNames,
  insertItem,
  moveItem,
  placeItem,
  removeItem,
  setAside,
  setValue,
  sharedFields,
  updateItem,
  withModernPartyNames,
  type NewItem,
} from '@/lib/lease-create/template-edits';
import type { EditableTemplate, TemplateProperty } from '@/lib/lease-create/template-service';
import {
  SECTIONS,
  type IncludeWhen,
  type TemplateContent,
  type TemplateSection,
} from '@/lib/lease-create/templates';
import { STATE_NAMES, stateName, type StateCode } from '@/lib/lease-create/us-states';
import { publishTemplateAction, saveTemplateDraftAction, setTemplatePropertiesAction } from '../actions';
import { ClauseBlock, problemFor, type ClauseEvents, type ClauseHandle } from './ClauseBlock';
import { Outline } from './Outline';
import { Panel, Value, type PanelTab } from './Panel';
import { PreviewOptions, PreviewSheet, usePreview } from './Preview';
import { VersionList, useVersions } from './Versions';
import styles from './template-editor.module.css';

const LIBRARY = '/leases/templates';

type Mode = 'edit' | 'preview' | 'history';
const MODES: [Mode, string][] = [
  ['edit', 'Edit'],
  ['preview', 'Preview'],
  ['history', 'History'],
];

type Picking =
  | { kind: 'field'; id: string; anchor: Anchor; replace?: HTMLElement }
  | { kind: 'clause'; section: TemplateSection; after?: string | null; anchor: Anchor };

export function TemplateEditor({
  template,
  properties: initialProperties,
  initialTab = 'values',
}: {
  template: EditableTemplate;
  properties: TemplateProperty[];
  initialTab?: PanelTab;
}) {
  const router = useRouter();
  const toast = useToast();
  const hydrated = useBuilderShell();
  const narrow = useMedia('(max-width: 1100px)');
  const small = useMedia('(max-width: 820px)');

  const { value: content, change, undo, redo, canUndo, canRedo } = useHistory(template.content);
  const [version, setVersion] = useState(template.version);
  const [hasDraft, setHasDraft] = useState(template.hasDraft);
  const revision = useRef(template.revision);
  const publishing = useRef<Promise<unknown> | null>(null);
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);

  const [mode, setMode] = useState<Mode>('edit');
  const [tab, setTab] = useState<PanelTab>(initialTab);
  const [sheet, setSheet] = useState<'outline' | 'panel' | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const [inView, setInView] = useState<string | null>(null);
  const [picking, setPicking] = useState<Picking | null>(null);
  const [chip, setChip] = useState<{ id: string; key: string; element: HTMLElement } | null>(null);
  const [checked, setChecked] = useState(false);
  /** Where the list of conflicts is open, and whether Publish opened it. */
  const [listing, setListing] = useState<{ anchor: Element; publish: boolean } | null>(null);
  const [conditions, setConditions] = useState<ReadonlySet<IncludeWhen>>(
    () => new Set(SAMPLE_CONDITIONS),
  );
  const [properties, setProperties] = useState(initialProperties);

  const canvas = useRef<HTMLDivElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const newest = useRef(content);
  useLayoutEffect(() => {
    newest.current = content;
  });

  /* ---------------------------------------------------------------- Saving and publishing */

  const save = useCallback(
    async (next: TemplateContent): Promise<SaveOutcome<EditableTemplate>> => {
      // A publish moves the revision on, so a save made meanwhile waits for it.
      await publishing.current;
      const result = await saveTemplateDraftAction(template.id, next, revision.current);
      if ('error' in result || 'conflict' in result) return result;
      revision.current = result.revision;
      setHasDraft(result.hasDraft);
      return { ok: true };
    },
    [template.id],
  );
  const autosave = useAutosave<TemplateContent, EditableTemplate>(content, save);
  const { flush, adopt, overwrite, conflict } = autosave;

  /** The library behind this page still shows the name and status it loaded with. */
  const edited = useRef(false);
  useEffect(() => {
    if (autosave.status !== 'saved') edited.current = true;
  }, [autosave.status]);
  useEffect(
    () => () => {
      if (edited.current) void flush().then(() => router.refresh());
    },
    [flush, router],
  );

  const found = useMemo(() => contentProblems(content), [content]);
  const problems = checked ? found : [];
  // Reading every clause again can wait until typing pauses.
  const settled = useDeferredValue(content);
  const conflicts = useMemo(() => templateConflicts(settled), [settled]);
  const conflictsOf = useMemo(() => {
    const byItem = new Map<string, Conflict[]>();
    for (const conflict of conflicts)
      for (const { itemId } of conflict.sides)
        if (itemId) byItem.set(itemId, [...(byItem.get(itemId) ?? []), conflict]);
    return byItem;
  }, [conflicts]);
  const flagged = new Map<string, 'bad' | 'warn'>([
    ...[...conflictsOf.keys()].map((id) => [id, 'warn'] as const),
    ...problems.flatMap(({ itemId }) => (itemId ? [[itemId, 'bad'] as const] : [])),
  ]);

  function showProblem(problem: ContentProblem) {
    setMode('edit');
    if (problem.part === 'name') return nameInput.current?.focus();
    if (problem.itemId) return focusClause(problem.itemId, problem.part === 'title' ? 'title' : 'end');
    if (problem.part === 'clauses') return toast.error(problem.message);
    setTab('fees');
    if (narrow) setSheet('panel');
  }

  async function publish(button?: Element) {
    if (busy) return;
    setChecked(true);
    if (found.length) return showProblem(found[0]);
    if (button && templateConflicts(content).length) return setListing({ anchor: button, publish: true });
    setListing(null);
    setBusy(true);
    try {
      if (!(await flush())) return;
      const request = publishTemplateAction(template.id, revision.current);
      publishing.current = request.catch(() => undefined);
      const result = await request;
      if ('error' in result) toast.error(result.error);
      else if ('problems' in result) showProblem(result.problems[0]);
      else if ('conflict' in result) toast.error('This template changed. Try again.');
      else {
        revision.current = result.template.revision;
        setVersion(result.template.version);
        setHasDraft(!sameContent(newest.current, result.template.content));
        setChecked(false);
        toast.success(`Version ${result.template.version} published`);
      }
    } catch {
      toast.error('The template could not be published.');
    } finally {
      publishing.current = null;
      setBusy(false);
    }
  }

  function takeTheirs(theirs: EditableTemplate) {
    revision.current = theirs.revision;
    setVersion(theirs.version);
    setHasDraft(theirs.hasDraft);
    adopt(theirs.content);
    // An edit like any other, so undo brings back what was here.
    change(() => theirs.content);
  }

  function keepMine(theirs: EditableTemplate) {
    revision.current = theirs.revision;
    setVersion(theirs.version);
    void overwrite();
  }

  async function leave() {
    if (!(await flush())) return setLeaving(true);
    // The library loads fresh when it is opened this way.
    edited.current = false;
    router.push(LIBRARY);
  }

  /* ----------------------------------------------------------------------------- Clauses */

  const [handles] = useState(() => new Map<string, ClauseHandle>());
  const [refs] = useState(() => new Map<string, (handle: ClauseHandle | null) => void>());
  const refFor = (id: string) => {
    let ref = refs.get(id);
    if (!ref) {
      ref = (handle) => {
        if (handle) handles.set(id, handle);
        else handles.delete(id);
      };
      refs.set(id, ref);
    }
    return ref;
  };

  /** False when the clause is not on screen, or not yet. */
  const scrollTo = useCallback((id: string, block: ScrollLogicalPosition = 'start') => {
    const clause = canvas.current?.querySelector(`[data-clause="${CSS.escape(id)}"]`);
    clause?.scrollIntoView({ block, behavior: 'instant' });
    return Boolean(clause);
  }, []);

  /** Runs once the lease on screen has caught up with an edit; false asks to be run again. */
  const after = useRef<(() => boolean | void) | null>(null);
  const settle = useCallback(() => {
    const run = after.current;
    if (run && run() !== false && after.current === run) after.current = null;
  }, []);
  useEffect(settle, [settle, content, mode]);

  const focusClause = useCallback(
    (id: string, part: 'title' | 'start' | 'end') => {
      const go = () => {
        const handle = handles.get(id);
        if (!handle) return false;
        scrollTo(id, 'center');
        if (part === 'title') handle.focusTitle();
        else handle.wording()?.focus(part);
        return true;
      };
      if (!go()) after.current = go;
    },
    [handles, scrollTo],
  );

  const place = useCallback(
    (id: string, recipe: (current: TemplateContent) => TemplateContent) => {
      // Moving a clause on the page drops focus from it, so give it back.
      const focused = document.activeElement as HTMLElement | null;
      after.current = () => {
        const handle = handles.get(id);
        if (focused?.isConnected && document.activeElement !== focused) {
          if (focused.isContentEditable) handle?.wording()?.focus('last');
          else focused.focus({ preventScroll: true });
        }
        scrollTo(id, 'nearest');
      };
      change(recipe);
    },
    [change, handles, scrollTo],
  );

  const freshId = useCallback(
    (slug?: string) => {
      const wanted = newItemId(template.id, slug);
      return slug && newest.current.items.some((item) => item.id === wanted)
        ? newItemId(template.id)
        : wanted;
    },
    [template.id],
  );

  const add = (item: ReadyClause, afterId: string | null | undefined, part: 'title' | 'start') => {
    setPicking(null);
    setSheet(null);
    focusClause(item.id, part);
    change((current) => addReady(current, item, afterId));
  };

  const remove = useCallback(
    (id: string) => {
      const { items } = newest.current;
      const gone = items.find((item) => item.id === id);
      if (!gone) return;
      const siblings = items.filter((item) => item.section === gone.section);
      const at = siblings.indexOf(gone);
      const before = siblings[at - 1]?.id ?? null;
      const next = siblings[at + 1]?.id ?? before;
      if (next) after.current = () => handles.get(next)?.focusTitle();
      change((current) => removeItem(current, id));
      toast.push({
        tone: 'info',
        message: `${gone.title.trim() || 'Clause'} deleted`,
        action: {
          label: 'Undo',
          onClick: () => {
            focusClause(id, 'title');
            change((current) => insertItem(current, gone, before));
          },
        },
      });
    },
    [change, focusClause, handles, toast],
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

  const conflictActions = useMemo<ConflictActions>(
    () => ({
      onGo: (id) => {
        setListing(null);
        setMode('edit');
        focusClause(id, 'end');
      },
      onIgnore: (conflict) => change((current) => setAside(current, conflict.id)),
      onUseField: (conflict, id) => {
        const item = newest.current.items.find((entry) => entry.id === id);
        const body = item && withLeaseField(item.title, item.body, conflict.subject);
        if (body) change((current) => updateItem(current, id, { body }));
        // Not a plain swap, so show where to make it.
        else focusClause(id, 'end');
      },
      onAddClause: (conflict) => {
        const ready = conflict.field && clauseWithField(conflict.field);
        if (!ready) return;
        const item = { ...ready, id: freshId(ready.id) };
        setListing(null);
        focusClause(item.id, 'end');
        change((current) => insertItem(current, item));
      },
    }),
    [change, focusClause, freshId],
  );

  const on = useMemo<ClauseEvents>(
    () => ({
      activate: (id) => {
        setActive(id);
        setInView(id);
      },
      change: (id, patch) => {
        const [[part, next]] = Object.entries(patch) as [keyof typeof patch, string][];
        const was = newest.current.items.find((item) => item.id === id)?.[part] ?? '';
        const run = part === 'includeWhen' ? null : editRun(was, next);
        change((current) => updateItem(current, id, patch), run ? `${id}:${part}:${run}` : undefined);
      },
      field: (id, anchor) => setPicking({ kind: 'field', id, anchor }),
      slash: (id) => {
        const handle = handles.get(id);
        const anchor = handle?.wording()?.caretRect() ?? handle?.element();
        if (anchor) setPicking({ kind: 'field', id, anchor });
      },
      chip: (id, key, element) => setChip({ id, key, element }),
      action: (id, action) => {
        const item = newest.current.items.find((entry) => entry.id === id);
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
        const anchor = handles.get(id)?.element();
        if (action === 'add' && anchor)
          setPicking({ kind: 'clause', section: item.section, after: id, anchor });
      },
      undo: back,
      redo: forward,
      conflict: conflictActions,
    }),
    [back, change, conflictActions, focusClause, forward, freshId, handles, place, remove],
  );

  const { values, labels } = content;
  const look = useMemo(() => chipLook({ values, labels }), [values, labels]);
  const fields = useMemo(() => {
    const used = sharedFields(contentFields(content));
    // Local rules read in one order whatever the wording's order is.
    return [
      ...LOCAL_RULE_KEYS.filter((key) => used.includes(key)),
      ...used.filter((key) => !LOCAL_RULE_KEYS.includes(key)),
    ];
  }, [content]);

  /* ----------------------------------------------------------------------------- Pickers */

  const fieldOptions = (): PickOption[] => {
    const used = contentFields(content);
    const own = [...new Set([...Object.keys(labels), ...used])].filter((key) => !knownField(key));
    return [
      ...own.map((key) => ({ id: key, label: fieldLabel(key, labels), group: 'Your fields', hint: values[key] })),
      ...LEASE_FIELDS.filter((field) => !field.legacy || used.includes(field.key)).map((field) => ({
        id: field.key,
        label: field.label,
        group: field.group,
        hint: field.source === 'template' ? values[field.key] : undefined,
      })),
    ];
  };

  function putField(key: string) {
    if (picking?.kind !== 'field') return;
    const wording = handles.get(picking.id)?.wording();
    setPicking(null);
    if (picking.replace) wording?.replaceField(picking.replace, key);
    else wording?.insertField(key);
  }

  function closePicker(escaped: boolean) {
    const open = picking;
    setPicking(null);
    if (!escaped || !open) return;
    if (open.kind === 'field') handles.get(open.id)?.wording()?.focus('last');
    else if (open.anchor instanceof HTMLElement) open.anchor.focus();
  }

  /* ---------------------------------------------------------------------------- Settings */

  function onState(state: string | null) {
    change((current) => applyState(current, state, freshId));
    const name = stateName(state);
    if (name) toast.success(`${name} rules applied`);
  }

  async function onProperties(ids: string[]) {
    const before = properties;
    setProperties((list) =>
      list.map((property) => ({
        ...property,
        defaultLeaseTemplateId: ids.includes(property.id)
          ? template.id
          : property.defaultLeaseTemplateId === template.id
            ? null
            : property.defaultLeaseTemplateId,
      })),
    );
    const result = await setTemplatePropertiesAction(template.id, ids).catch(() => ({
      error: 'The properties could not be updated.',
    }));
    if ('error' in result) {
      setProperties(before);
      toast.error(result.error);
    }
  }

  const preview = usePreview(content, conditions);
  const versions = useVersions(template.id, mode === 'history', version);
  useEffect(settle, [settle, versions.content]);
  /** A version's wording under the name the template has now. */
  const older = versions.content && { ...versions.content, name: content.name };
  const restorable = older && !sameContent(older, content);

  function restore() {
    if (!older) return;
    change(() => older);
    setMode('edit');
    toast.success(`Version ${versions.selected} restored`);
  }

  /* ------------------------------------------------------------------------------ Layout */

  // The outline follows along as the page is scrolled by hand.
  const byHand = useRef(false);
  const follow = () => {
    const root = canvas.current;
    if (!byHand.current || !root) return;
    const line = root.getBoundingClientRect().top + 140;
    let current: string | null = null;
    for (const element of root.querySelectorAll<HTMLElement>('[data-clause]')) {
      if (element.getBoundingClientRect().top > line) break;
      current = element.dataset.clause ?? null;
    }
    setInView(current);
  };

  const shownItems =
    mode === 'preview' ? preview.terms : mode === 'history' ? (versions.content?.items ?? []) : content.items;

  function show(next: Mode) {
    setListing(null);
    setPicking(null);
    setChip(null);
    setSheet(null);
    byHand.current = false;
    const at = inView;
    // Stay on the clause that was being read.
    after.current = at ? () => scrollTo(at) : null;
    setMode(next);
  }

  const outline = (
    <Outline
      items={shownItems}
      current={inView}
      flagged={flagged}
      readOnly={mode !== 'edit'}
      onGo={(id) => {
        byHand.current = false;
        setInView(id);
        setSheet(null);
        if (mode === 'edit') setActive(id);
        scrollTo(id);
      }}
      onPlace={(id, index) => place(id, (current) => placeItem(current, id, index))}
      onMove={(id, by) => place(id, (current) => moveItem(current, id, by))}
      onAdd={(section, button) => {
        // On a phone the outline is a sheet over the page, so the list opens on the page instead.
        const anchor = small ? canvas.current?.querySelector(`[data-add="${section}"]`) : button;
        if (!anchor) return;
        if (small) anchor.scrollIntoView({ block: 'center' });
        setSheet(null);
        setPicking({ kind: 'clause', section, anchor });
      }}
    />
  );
  const panel =
    mode === 'preview' ? (
      <PreviewOptions content={content} on={conditions} onChange={setConditions} />
    ) : mode === 'history' ? (
      <VersionList versions={versions} current={version} />
    ) : (
      <Panel
        tab={tab}
        onTab={setTab}
        content={content}
        fields={fields}
        problems={problems}
        templateId={template.id}
        properties={properties}
        canUse={version > 0}
        onState={onState}
        onValue={(key, value) => change((current) => setValue(current, key, value), `value:${key}`)}
        onFee={(patch, key) =>
          change(
            (current) => ({ ...current, defaultFees: { ...current.defaultFees, ...patch } }),
            `fee:${key}`,
          )
        }
        onProperties={(ids) => void onProperties(ids)}
      />
    );

  const saving = autosave.status === 'saving' || autosave.status === 'waiting';
  const unsaved = autosave.status === 'failed' || autosave.status === 'conflict';
  const status = unsaved
    ? 'Not saved'
    : saving
      ? 'Saving…'
      : hasDraft
        ? 'Draft saved'
        : `Version ${version}`;
  const nameProblem = problems.find((problem) => problem.part === 'name')?.message;

  function onKeyDown(event: KeyboardEvent) {
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
    const key = event.key.toLowerCase();
    if (key === 's') {
      event.preventDefault();
      void flush();
      return;
    }
    if (mode !== 'edit' || (key !== 'z' && key !== 'y')) return;
    if ((event.target as HTMLElement).closest('input[type="search"], [role="combobox"], dialog')) return;
    event.preventDefault();
    if (key === 'y' || event.shiftKey) forward();
    else back();
  }

  const chipRule = chip && stateLaw(content.state)?.rules[chip.key as LocalField];

  return (
    <div
      className={styles.page}
      role="region"
      aria-label="Lease template"
      inert={!hydrated}
      onKeyDown={onKeyDown}
    >
      <header className={styles.bar}>
        <Link
          className={styles.back}
          href={LIBRARY}
          aria-label="Lease templates"
          onClick={(event) => {
            if (event.metaKey || event.ctrlKey || event.shiftKey) return;
            event.preventDefault();
            void leave();
          }}
        >
          <Glyph name="back" />
        </Link>
        <div className={styles.identity}>
          <h1 className={styles.srOnly}>{content.name || 'Untitled lease'}</h1>
          <input
            ref={nameInput}
            className={styles.name}
            value={content.name}
            maxLength={LIMITS.name}
            readOnly={mode !== 'edit'}
            aria-label="Template name"
            placeholder="Untitled lease"
            aria-invalid={nameProblem ? true : undefined}
            aria-describedby={nameProblem ? 'template-name-problem' : undefined}
            onChange={(event) =>
              change((current) => ({ ...current, name: event.target.value }), 'name')
            }
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.currentTarget.blur();
            }}
          />
          {nameProblem && (
            <span className={styles.problem} id="template-name-problem">
              {nameProblem}
            </span>
          )}
          {content.state && (
            <span className={styles.stateTag}>{STATE_NAMES[content.state as StateCode]}</span>
          )}
        </div>
        <div className={styles.status} data-tone={unsaved ? 'bad' : saving ? 'busy' : hasDraft ? 'draft' : 'ok'}>
          <span role="status">{status}</span>
          {autosave.status === 'failed' && (
            <button type="button" className={styles.textButton} onClick={() => void flush()}>
              Retry
            </button>
          )}
        </div>
        {conflicts.length > 0 && mode !== 'history' && (
          <button
            type="button"
            className={styles.conflictCount}
            aria-expanded={listing !== null}
            onClick={(event) => {
              const anchor = event.currentTarget;
              setListing((open) => (open ? null : { anchor, publish: false }));
            }}
          >
            <Glyph name="alert" />
            {conflicts.length === 1 ? '1 conflict' : `${conflicts.length} conflicts`}
          </button>
        )}
        <div className={styles.history}>
          <button
            type="button"
            className="icon-btn"
            aria-label="Undo"
            title="Undo"
            disabled={!canUndo || mode !== 'edit'}
            onClick={back}
          >
            <Glyph name="undo" />
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label="Redo"
            title="Redo"
            disabled={!canRedo || mode !== 'edit'}
            onClick={forward}
          >
            <Glyph name="redo" />
          </button>
        </div>
        <div className={cx(styles.segments, styles.modes)} role="group" aria-label="View">
          {MODES.map(([key, label]) => (
            <button key={key} type="button" aria-pressed={mode === key} onClick={() => show(key)}>
              {label}
            </button>
          ))}
        </div>
        {mode === 'history' ? (
          <button
            type="button"
            className={cx('btn btn-primary', styles.primary)}
            disabled={!restorable}
            onClick={restore}
          >
            Restore
          </button>
        ) : (
          <button
            type="button"
            className={cx('btn btn-primary', styles.primary)}
            disabled={busy || (!hasDraft && autosave.status === 'saved')}
            aria-busy={busy || undefined}
            onClick={(event) => void publish(event.currentTarget)}
          >
            {busy ? 'Publishing…' : 'Publish'}
          </button>
        )}
      </header>

      <div className={styles.body} data-mode={mode}>
        {!small && <aside className={styles.left}>{outline}</aside>}

        <div
          ref={canvas}
          className={styles.canvas}
          onScroll={follow}
          onWheel={() => {
            byHand.current = true;
          }}
          onTouchMove={() => {
            byHand.current = true;
          }}
        >
          {conflict && (
            <div className={styles.banner} role="alert" data-tone="warn">
              <Glyph name="alert" />
              <strong>{conflict.savedBy ?? 'Someone else'} also changed this template</strong>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => takeTheirs(conflict)}>
                Load theirs
              </button>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => keepMine(conflict)}>
                Keep mine
              </button>
            </div>
          )}
          {autosave.status === 'failed' && (
            <div className={styles.banner} role="alert" data-tone="bad">
              <Glyph name="alert" />
              <strong>{autosave.error}</strong>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => void flush()}>
                Retry
              </button>
            </div>
          )}
          {mode === 'history' && versions.error && (
            <div className={styles.banner} role="alert" data-tone="bad">
              <Glyph name="alert" />
              <strong>{versions.error}</strong>
            </div>
          )}
          {mode === 'edit' && hasOldPartyNames(content) && (
            <div className={styles.banner}>
              <strong>This wording says Lessor and Lessee</strong>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => change(withModernPartyNames)}
              >
                Use Landlord and Tenant
              </button>
            </div>
          )}

          {mode === 'preview' && (
            <PreviewSheet
              content={content}
              terms={preview.terms}
              values={preview.values}
              on={conditions}
            />
          )}
          {mode === 'history' && versions.content && (
            <TemplateSheet content={versions.content} />
          )}
          {mode === 'edit' && (
            <Sheet className={styles.editing}>
              {SECTIONS.map((section) => {
                const list = content.items.filter((item) => item.section === section);
                return (
                  <SheetSection key={section} title={SECTION_TITLES[section]}>
                    {list.map((item, index) => (
                      <div key={item.id} className={styles.slot}>
                        <button
                          type="button"
                          className={styles.insert}
                          tabIndex={-1}
                          aria-hidden="true"
                          title="Add clause here"
                          onClick={(event) =>
                            setPicking({
                              kind: 'clause',
                              section,
                              after: list[index - 1]?.id ?? null,
                              anchor: event.currentTarget,
                            })
                          }
                        >
                          <span>
                            <Glyph name="plus" />
                          </span>
                        </button>
                        <ClauseBlock
                          ref={refFor(item.id)}
                          item={item}
                          number={index + 1}
                          active={active === item.id}
                          first={index === 0}
                          last={index === list.length - 1}
                          titleProblem={problemFor(problems, item.id, 'title')}
                          bodyProblem={problemFor(problems, item.id, 'body')}
                          conflicts={conflictsOf.get(item.id)}
                          chip={look}
                          on={on}
                        />
                      </div>
                    ))}
                    <button
                      type="button"
                      className={styles.add}
                      data-add={section}
                      onClick={(event) =>
                        setPicking({ kind: 'clause', section, anchor: event.currentTarget })
                      }
                    >
                      <Glyph name="plus" />
                      {{ CLAUSE: 'Add clause', RULE: 'Add rule', DISCLOSURE: 'Add disclosure' }[section]}
                    </button>
                  </SheetSection>
                );
              })}
            </Sheet>
          )}
        </div>

        {!narrow && <aside className={styles.right}>{panel}</aside>}
      </div>

      {narrow && (
        <nav className={styles.dock} aria-label="Template tools">
          {small && (
            <button type="button" onClick={() => setSheet('outline')}>
              <Glyph name="list" />
              Outline
            </button>
          )}
          <button type="button" onClick={() => setSheet('panel')}>
            <Glyph name={mode === 'history' ? 'history' : 'sliders'} />
            {mode === 'preview' ? 'Example' : mode === 'history' ? 'Versions' : 'Settings'}
          </button>
        </nav>
      )}
      {small && (
        <Dialog
          open={sheet === 'outline'}
          onClose={() => setSheet(null)}
          title="Outline"
          className={styles.drawer}
        >
          {outline}
        </Dialog>
      )}
      {narrow && (
        <Dialog
          open={sheet === 'panel'}
          onClose={() => setSheet(null)}
          title={mode === 'preview' ? 'Example lease' : mode === 'history' ? 'Versions' : 'Settings'}
          className={styles.drawer}
        >
          {panel}
        </Dialog>
      )}

      {listing && conflicts.length > 0 && (
        <Popover
          anchor={listing.anchor}
          label="Conflicts"
          className={styles.conflictCard}
          onClose={(escaped) => {
            const { anchor } = listing;
            setListing(null);
            if (escaped && anchor instanceof HTMLElement) anchor.focus();
          }}
        >
          <ConflictList conflicts={conflicts} look={look} {...conflictActions}>
            {listing.publish && (
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => void publish()}>
                Publish anyway
              </button>
            )}
          </ConflictList>
        </Popover>
      )}
      {picking?.kind === 'field' && (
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
      )}
      {picking?.kind === 'clause' && (
        <PickList
          key="clause"
          anchor={picking.anchor}
          label={SECTION_TITLES[picking.section]}
          placeholder="Search or name a new one"
          first={{ id: 'blank', label: 'Blank', group: '' }}
          options={clauseSuggestions(content, picking.section).map((item) => ({
            id: item.id,
            label: item.title,
            group: item.group,
            keywords: item.body,
          }))}
          create={(query) => `New “${query}”`}
          onPick={(option) => {
            const { section, after: at } = picking;
            const ready = clauseSuggestions(content, section).find((item) => item.id === option.id);
            if (!ready) return add(blank(section, freshId()), at, 'title');
            add({ ...ready, id: freshId(ready.id) }, at, 'start');
          }}
          onCreate={(query) =>
            add({ ...blank(picking.section, freshId()), title: query }, picking.after, 'start')
          }
          onClose={closePicker}
        />
      )}
      {chip && (
        <Popover
          anchor={chip.element}
          label={fieldLabel(chip.key, labels)}
          className={styles.chipCard}
          onClose={(escaped) => {
            setChip(null);
            if (escaped) handles.get(chip.id)?.wording()?.focus('last');
          }}
        >
          {isLeaseField(chip.key) ? (
            <strong>{fieldLabel(chip.key, labels)}</strong>
          ) : (
            <>
              {!knownField(chip.key) && (
                <div className={styles.value}>
                  <label htmlFor="field-name">Field</label>
                  <input
                    id="field-name"
                    className={styles.control}
                    value={labels[chip.key] ?? fieldLabel(chip.key)}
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
              <Value
                name={chip.key}
                label={knownField(chip.key) ? fieldLabel(chip.key, labels) : 'Value'}
                value={values[chip.key] ?? ''}
                state={content.state as StateCode | null}
                rule={chipRule ?? undefined}
                autoFocus
                onChange={(value) =>
                  change((current) => setValue(current, chip.key, value), `value:${chip.key}`)
                }
                onDone={() => {
                  setChip(null);
                  handles.get(chip.id)?.wording()?.focus('last');
                }}
              />
            </>
          )}
          <footer>
            <button
              type="button"
              className={styles.textButton}
              onClick={() => {
                setChip(null);
                setPicking({ kind: 'field', id: chip.id, anchor: chip.element, replace: chip.element });
              }}
            >
              Change field
            </button>
            <button
              type="button"
              className={cx(styles.textButton, styles.danger)}
              onClick={() => {
                setChip(null);
                handles.get(chip.id)?.wording()?.replaceField(chip.element, null);
              }}
            >
              Remove
            </button>
          </footer>
        </Popover>
      )}

      <ConfirmDialog
        open={leaving}
        onClose={() => setLeaving(false)}
        title="Leave without saving?"
        description="Your latest changes did not reach the server."
        confirmLabel="Leave"
        onConfirm={() => router.push(LIBRARY)}
      />
    </div>
  );
}

const blank = (section: TemplateSection, id: string): NewItem => ({
  id,
  section,
  title: '',
  body: '',
  includeWhen: 'ALWAYS',
  required: false,
});
