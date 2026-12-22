'use client';

import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Ref,
} from 'react';
import { addStateTemplateAction } from '@/app/(manager)/leases/new/actions';
import { Dialog, cx, useToast } from '@/components/ui';
import type { ClauseHandle } from '@/components/lease-document/ClauseEditor';
import { ConflictList, type ConflictActions } from '@/components/lease-document/Conflicts';
import { LeaseOpening, leaseLook } from '@/components/lease-document/LeaseSheet';
import { Outline } from '@/components/lease-document/Outline';
import { PickList, type PickOption } from '@/components/lease-document/PickList';
import { Popover, type Anchor } from '@/components/lease-document/Popover';
import { Sheet, SheetSection } from '@/components/lease-document/Sheet';
import { ValueField } from '@/components/lease-document/ValueField';
import { useClauses } from '@/components/lease-document/useClauses';
import { useMedia } from '@/components/lease-document/useMedia';
import ws from '@/components/lease-document/workspace.module.css';
import type { Agreement } from '@/lib/lease-create/agreement';
import type { Conflict } from '@/lib/lease-create/conflicts';
import { LEASE_FIELDS, fieldLabel, fieldsIn, knownField } from '@/lib/lease-create/fields';
import {
  addTerm,
  chooseTemplate,
  freshTermId,
  removeTerm,
  resetTerm,
  resetTerms,
  restoreTerm,
  revertTerms,
  setConflictAside,
  setTermValue,
  termSuggestions,
  updateTerm,
  withChargeClause,
  withFieldInTerm,
} from '@/lib/lease-create/lease-edits';
import type { LeaseSummary } from '@/lib/lease-create/lease-summary';
import { changedItem, editRun } from '@/lib/lease-create/template-edits';
import {
  SECTION_TITLES,
  SECTIONS,
  type ResolvedTerm,
  type TemplateDefinition,
  type TemplateSection,
} from '@/lib/lease-create/templates';
import { WIZARD_STEPS, type WizardDraft } from '@/lib/lease-create/types';
import type { StateCode } from '@/lib/lease-create/us-states';
import { AgreementPanel, stepFor, valueInput } from './AgreementPanel';
import { LeaseClause, type LeaseClauseEvents } from './LeaseClause';
import { Glyph } from './icons';
import styles from './lease-builder.module.css';

export type AgreementHandle = {
  /** Shows the first thing that is left to settle. */
  point: () => void;
};

type Picking =
  | { kind: 'field'; id: string; anchor: Anchor }
  | { kind: 'clause'; section: TemplateSection; anchor: Anchor };

const ADD: Record<TemplateSection, string> = {
  CLAUSE: 'Add clause',
  RULE: 'Add rule',
  DISCLOSURE: 'Add disclosure',
};
/** Undo and redo compare whole clauses. */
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

/** This lease's wording, written on the page it is signed on. */
export function AgreementStep({
  ref,
  draft,
  agreement,
  summary,
  change,
  undo,
  redo,
  canUndo,
  canRedo,
  tried,
  templates,
  onTemplates,
  onGo,
}: {
  ref?: Ref<AgreementHandle>;
  draft: WizardDraft;
  /** Null until there is a template. */
  agreement: Agreement | null;
  summary: LeaseSummary;
  /** Changes with the same key in quick succession are one step to undo. */
  change: (recipe: (current: WizardDraft) => WizardDraft, key?: string) => void;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  /** Points out clauses that have no title or wording. */
  tried: boolean;
  templates: TemplateDefinition[];
  onTemplates: (added: TemplateDefinition) => void;
  onGo: (step: number) => void;
}) {
  const toast = useToast();
  const narrow = useMedia('(max-width: 1100px)');
  const small = useMedia('(max-width: 820px)');
  const [sheet, setSheet] = useState<'outline' | 'panel' | null>(null);
  const [picking, setPicking] = useState<Picking | null>(null);
  const [chip, setChip] = useState<{ id: string; key: string; element: HTMLElement } | null>(null);
  /** The button the list of conflicts opens from. */
  const [listing, setListing] = useState<Element | null>(null);
  const conflictButton = useRef<HTMLButtonElement>(null);
  const {
    canvas,
    scrolling,
    active,
    setActive,
    inView,
    setInView,
    refFor,
    handle,
    scrollTo,
    afterEdit,
    focusClause,
    goTo,
  } = useClauses();

  const terms = useMemo(() => agreement?.terms ?? [], [agreement]);
  const included = useMemo(() => terms.filter((term) => term.included), [terms]);
  const blanks = agreement?.blanks ?? [];
  const conflicts = useMemo(() => agreement?.conflicts ?? [], [agreement]);
  const newest = useRef({ draft, agreement });
  useLayoutEffect(() => {
    newest.current = { draft, agreement };
  });

  const conflictsOf = useMemo(() => {
    const byItem = new Map<string, Conflict[]>();
    for (const conflict of conflicts)
      for (const { itemId } of conflict.sides)
        if (itemId) byItem.set(itemId, [...(byItem.get(itemId) ?? []), conflict]);
    return byItem;
  }, [conflicts]);
  const isEmpty = (term: ResolvedTerm) => !term.title.trim() || !term.source.trim();
  const flagged = new Map<string, 'bad' | 'warn'>([
    ...[...conflictsOf.keys()].map((id) => [id, 'warn'] as const),
    ...(tried ? included.filter(isEmpty).map((term) => [term.id, 'bad'] as const) : []),
  ]);
  const look = useMemo(
    () => leaseLook(draft.template, agreement?.context ?? { values: {} }),
    [draft.template, agreement],
  );

  /* -------------------------------------------------------------------- What is left to do */

  const panelBox = useRef<HTMLDivElement>(null);
  const [filling, setFilling] = useState(0);
  useEffect(() => {
    if (filling)
      panelBox.current
        ?.querySelector<HTMLElement>('[data-blank] :is(input, textarea, button)')
        ?.focus();
  }, [filling]);
  const fill = () => {
    if (narrow) setSheet('panel');
    setFilling((count) => count + 1);
  };
  useImperativeHandle(ref, () => ({
    point: () => {
      const empty = included.find(isEmpty);
      if (empty) focusClause(empty.id, empty.title.trim() ? 'start' : 'title');
      else if (blanks.length) fill();
      else if (conflicts.length) setListing(conflictButton.current);
    },
  }));

  /* ------------------------------------------------------------------------------- Clauses */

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
            focusClause(id, 'title');
            change((current) => revertTerms(current, before, after));
          },
        },
      });
    },
    [afterEdit, change, focusClause, handle, toast],
  );

  const conflictActions = useMemo<ConflictActions>(
    () => ({
      onGo: (id) => {
        setListing(null);
        focusClause(id, 'end');
      },
      onIgnore: (conflict) => change((current) => setConflictAside(current, conflict)),
      onUseField: (conflict, id) => {
        const { draft: now, agreement: read } = newest.current;
        const next = read && withFieldInTerm(now, read, id, conflict.subject);
        if (next) change(() => next);
        // Not a plain swap, so show where to make it.
        else focusClause(id, 'end');
      },
      onAddClause: (conflict) => {
        const { draft: now, agreement: read } = newest.current;
        const added = read && conflict.field && withChargeClause(now, read, conflict.field);
        if (!added) return;
        setListing(null);
        focusClause(added.id, 'end');
        change(() => added.draft);
      },
    }),
    [change, focusClause],
  );

  const on = useMemo<LeaseClauseEvents>(
    () => ({
      activate: (id) => {
        setActive(id);
        setInView(id);
      },
      change: (id, patch) => {
        const term = newest.current.agreement?.terms.find((entry) => entry.id === id);
        const [[part, next]] = Object.entries(patch) as ['title' | 'body', string][];
        const run = editRun((part === 'title' ? term?.title : term?.source) ?? '', next);
        change(
          (current) => updateTerm(current, id, patch),
          run ? `${id}:${part}:${run}` : undefined,
        );
      },
      field: (id, anchor) => setPicking({ kind: 'field', id, anchor }),
      slash: (id) => {
        const clause = handle(id);
        const anchor = clause?.wording()?.caretRect() ?? clause?.element();
        if (anchor) setPicking({ kind: 'field', id, anchor });
      },
      chip: (id, key, element) => setChip({ id, key, element }),
      action: (id, action) => {
        const term = newest.current.agreement?.terms.find((entry) => entry.id === id);
        if (action === 'remove') remove(id);
        if (action === 'reset') change((current) => resetTerm(current, id));
        if (action === 'bold') change((current) => updateTerm(current, id, { bold: !term?.bold }));
      },
      step: onGo,
      undo: back,
      redo: forward,
      conflict: conflictActions,
    }),
    [back, change, conflictActions, forward, handle, onGo, remove, setActive, setInView],
  );

  /* ------------------------------------------------------------------------------- Pickers */

  const fieldOptions = (): PickOption[] => {
    const labels = draft.template?.labels ?? {};
    const used = new Set(terms.flatMap((term) => fieldsIn(term.source)));
    const own = [...new Set([...Object.keys(labels), ...used])].filter((key) => !knownField(key));
    const option = (id: string, label: string, group: string) => {
      const { text, tone, hue } = look(id);
      return { id, label, group, hue, hint: tone === 'blank' ? undefined : text };
    };
    return [
      ...own.map((key) => option(key, fieldLabel(key, labels), 'Your fields')),
      ...LEASE_FIELDS.filter((field) => !field.legacy || used.has(field.key)).map((field) =>
        option(field.key, field.label, field.group),
      ),
    ];
  };

  const add = (section: TemplateSection, picked?: string, title = '') => {
    setPicking(null);
    setSheet(null);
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

  function closePicker(escaped: boolean) {
    const open = picking;
    setPicking(null);
    if (!escaped || !open) return;
    if (open.kind === 'field') handle(open.id)?.wording()?.focus('last');
    else if (open.anchor instanceof HTMLElement) open.anchor.focus();
  }

  /* ------------------------------------------------------------------------------ Template */

  function onTemplate(template: TemplateDefinition) {
    const before = draft;
    change((current) => chooseTemplate(current, template));
    toast.push({
      tone: 'info',
      message: `${template.name} applied`,
      action: { label: 'Undo', onClick: () => change(() => before) },
    });
  }

  function onReset() {
    const before = draft;
    const after = resetTerms(before);
    change((current) => resetTerms(current));
    toast.push({
      tone: 'info',
      message: 'Back to the template’s wording',
      action: {
        label: 'Undo',
        onClick: () => change((current) => revertTerms(current, before, after)),
      },
    });
  }

  async function onState(state: StateCode) {
    const result = await addStateTemplateAction(state).catch(() => ({
      error: 'The template could not be added.',
    }));
    if ('error' in result) return toast.error(result.error);
    onTemplates(result.template);
    onTemplate(result.template);
  }

  const outline = (
    <Outline
      items={included}
      current={inView}
      flagged={flagged}
      onGo={(id) => {
        setSheet(null);
        setActive(id);
        goTo(id);
      }}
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
  const panel = (
    <div ref={panelBox}>
      <AgreementPanel
        // A different template asks for different things.
        key={draft.template?.id ?? ''}
        draft={draft}
        agreement={agreement}
        templates={templates}
        onValue={(key, value) =>
          change((current) => setTermValue(current, key, value), `value:${key}`)
        }
        onTemplate={onTemplate}
        onState={onState}
        onReset={onReset}
        onGo={onGo}
      />
    </div>
  );
  const chipStep = chip && stepFor(draft, chip.key);

  return (
    <div className={cx(ws.body, styles.agreement)}>
      {!small && <aside className={ws.left}>{outline}</aside>}
      <div className={styles.writing}>
        <div className={styles.tools} role="toolbar" aria-label="Agreement tools">
          {small && (
            <button type="button" className={ws.tool} onClick={() => setSheet('outline')}>
              <Glyph name="list" />
              Outline
            </button>
          )}
          <div className={ws.history}>
            <button
              type="button"
              className="icon-btn"
              aria-label="Undo"
              title="Undo"
              disabled={!canUndo}
              onClick={back}
            >
              <Glyph name="undo" />
            </button>
            <button
              type="button"
              className="icon-btn"
              aria-label="Redo"
              title="Redo"
              disabled={!canRedo}
              onClick={forward}
            >
              <Glyph name="redo" />
            </button>
          </div>
          <span className={styles.gap} />
          {blanks.length > 0 && (
            <button type="button" className={ws.conflictCount} onClick={fill}>
              {blanks.length} to fill in
            </button>
          )}
          {conflicts.length > 0 && (
            <button
              ref={conflictButton}
              type="button"
              className={ws.conflictCount}
              aria-expanded={listing !== null}
              onClick={(event) => {
                const button = event.currentTarget;
                setListing((open) => (open ? null : button));
              }}
            >
              <Glyph name="alert" />
              {conflicts.length === 1 ? '1 conflict' : `${conflicts.length} conflicts`}
            </button>
          )}
          {narrow && (
            <button type="button" className={ws.tool} onClick={() => setSheet('panel')}>
              <Glyph name="sliders" />
              Values
            </button>
          )}
        </div>
        <div ref={canvas} className={ws.canvas} {...scrolling}>
          {agreement ? (
            <Sheet>
              <LeaseOpening summary={summary} gaps />
              {SECTIONS.map((section) => (
                <SheetSection key={section} title={SECTION_TITLES[section]}>
                  {included
                    .filter((term) => term.section === section)
                    .map((term, index) => (
                      <LeaseClause
                        key={term.id}
                        ref={refFor(term.id) as (handle: ClauseHandle | null) => void}
                        term={term}
                        added={Boolean(draft.termOverrides[term.id]?.section)}
                        number={index + 1}
                        active={active === term.id}
                        titleProblem={tried && !term.title.trim() ? 'Add a title.' : undefined}
                        bodyProblem={tried && !term.source.trim() ? 'Add wording.' : undefined}
                        conflicts={conflictsOf.get(term.id)}
                        chip={look}
                        on={on}
                      />
                    ))}
                  <button
                    type="button"
                    className={ws.add}
                    data-add={section}
                    onClick={(event) =>
                      setPicking({ kind: 'clause', section, anchor: event.currentTarget })
                    }
                  >
                    <Glyph name="plus" />
                    {ADD[section]}
                  </button>
                </SheetSection>
              ))}
            </Sheet>
          ) : (
            <p className={styles.empty}>Choose a template</p>
          )}
        </div>
      </div>
      {!narrow && <aside className={ws.right}>{panel}</aside>}

      {small && (
        <Dialog
          open={sheet === 'outline'}
          onClose={() => setSheet(null)}
          title="Outline"
          className={ws.drawer}
        >
          {outline}
        </Dialog>
      )}
      {narrow && (
        <Dialog
          open={sheet === 'panel'}
          onClose={() => setSheet(null)}
          title="Values"
          className={ws.drawer}
        >
          {panel}
        </Dialog>
      )}
      {listing && conflicts.length > 0 && (
        <Popover
          anchor={listing}
          label="Conflicts"
          className={ws.conflictCard}
          onClose={(escaped) => {
            setListing(null);
            if (escaped) conflictButton.current?.focus();
          }}
        >
          <ConflictList conflicts={conflicts} look={look} {...conflictActions} />
        </Popover>
      )}
      {picking?.kind === 'field' && (
        <PickList
          key="field"
          anchor={picking.anchor}
          label="Fields"
          placeholder="Search fields"
          options={fieldOptions()}
          onPick={(option) => {
            const wording = handle(picking.id)?.wording();
            setPicking(null);
            wording?.insertField(option.id);
          }}
          onClose={closePicker}
        />
      )}
      {picking?.kind === 'clause' && agreement && (
        <PickList
          key="clause"
          anchor={picking.anchor}
          label={SECTION_TITLES[picking.section]}
          placeholder="Search or name a new one"
          first={{ id: 'blank', label: 'Blank', group: '' }}
          options={termSuggestions(draft, agreement, picking.section).map((term) => ({
            id: term.id,
            label: term.title,
            group: term.group,
            keywords: term.body,
          }))}
          create={(query) => `New “${query}”`}
          onPick={(option) => add(picking.section, option.id)}
          onCreate={(query) => add(picking.section, undefined, query)}
          onClose={closePicker}
        />
      )}
      {chip && (
        <Popover
          anchor={chip.element}
          label={fieldLabel(chip.key, draft.template?.labels)}
          className={ws.chipCard}
          onClose={(escaped) => {
            setChip(null);
            if (escaped) handle(chip.id)?.wording()?.focus('last');
          }}
        >
          {chipStep === null && chip.key !== 'property_address' ? (
            <ValueField
              {...valueInput(draft, chip.key)}
              autoFocus
              onChange={(value) =>
                change((current) => setTermValue(current, chip.key, value), `value:${chip.key}`)
              }
              onDone={() => {
                setChip(null);
                handle(chip.id)?.wording()?.focus('last');
              }}
            />
          ) : (
            <>
              <strong>{fieldLabel(chip.key, draft.template?.labels)}</strong>
              {look(chip.key).tone !== 'blank' && (
                <p className={styles.chipValue}>{look(chip.key).text}</p>
              )}
              {chipStep !== null && (
                <button type="button" className={ws.textButton} onClick={() => onGo(chipStep)}>
                  Change in {WIZARD_STEPS[chipStep]}
                </button>
              )}
            </>
          )}
        </Popover>
      )}
    </div>
  );
}
