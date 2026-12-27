'use client';

import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import { flushSync } from 'react-dom';
import {
  loadTemplatesAction,
  publishTemplateAction,
  saveTemplateDraftAction,
} from '@/app/(manager)/leases/templates/actions';
import { ConflictList } from '@/components/lease-document/Conflicts';
import { TemplateSheet, chipLook } from '@/components/lease-document/TemplateSheet';
import { useAutosave, type SaveOutcome } from '@/components/lease-document/useAutosave';
import { useHistory } from '@/components/lease-document/useHistory';
import ws from '@/components/lease-document/workspace.module.css';
import { Fold, focusControl } from '@/components/lease-editor/controls';
import styles from '@/components/lease-editor/editor.module.css';
import { MoreMenu } from '@/components/look/Panel';
import { useCover } from '@/components/look/cover';
import look from '@/components/look/look.module.css';
import { load } from '@/components/shell/go';
import { Icon } from '@/components/shell/Icons';
import { Properties, saysUsers, usersOf } from '@/components/templates/Properties';
import { ConfirmDialog, cx, useToast } from '@/components/ui';
import { templateConflicts } from '@/lib/lease-create/conflicts';
import { LAW_CHECKED, stateLaw } from '@/lib/lease-create/state-leases';
import {
  FEE_FIELDS,
  contentProblems,
  sameContent,
  type ContentProblem,
} from '@/lib/lease-create/template-content';
import {
  hasOldPartyNames,
  moveItem,
  placeItem,
  withModernPartyNames,
} from '@/lib/lease-create/template-edits';
import type { EditableTemplate, TemplateProperty } from '@/lib/lease-create/template-service';
import type { TemplateContent, TemplateSection } from '@/lib/lease-create/templates';
import { stateName } from '@/lib/lease-create/us-states';
import { Contents } from './Contents';
import { Paper } from './Paper';
import { PreviewOptions, PreviewSheet, usePreview } from './Preview';
import { MoreFees, Terms, Values } from './Terms';
import { VersionList, useVersions } from './Versions';
import { useWording } from './useWording';
import { usualField } from './values';

type Mode = 'edit' | 'preview' | 'versions';
type Side = 'panel' | 'paper';
/** What stands beside the paper. */
const BESIDE: Record<Mode, string> = { edit: 'Terms', preview: 'Options', versions: 'Versions' };

const KINDS: Record<TemplateSection, string> = {
  CLAUSE: 'Clause',
  RULE: 'Rule',
  DISCLOSURE: 'Disclosure',
};

/** A problem, with the clause or the fee it is about. */
function says({ part, itemId, message }: ContentProblem, { items }: TemplateContent): string {
  const item = items.find((entry) => entry.id === itemId);
  if (item) {
    const number = items.filter(({ section }) => section === item.section).indexOf(item) + 1;
    return `${item.title.trim() || `${KINDS[item.section]} ${number}`}: ${message}`;
  }
  const fee = FEE_FIELDS.find(([field]) => field === part)?.[1];
  const about = part === 'graceDays' ? 'Late after' : fee;
  return about ? `${about}: ${message}` : message;
}

/** A template on one page: the paper, and beside it what every lease made from it starts with. */
export function TemplateEditor({
  template,
  properties: given,
}: {
  template: EditableTemplate;
  properties: TemplateProperty[];
}) {
  const { id } = template;
  const toast = useToast();
  const root = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const panel = useRef<HTMLElement>(null);
  /** To the preview and back. */
  const toggle = useRef<HTMLButtonElement>(null);
  const ready = useCover(root);
  const { value: content, change, undo, redo, canUndo, canRedo } = useHistory(template.content);
  const [version, setVersion] = useState(template.version);
  const [hasDraft, setHasDraft] = useState(template.hasDraft);
  const revision = useRef(template.revision);
  const publishing = useRef<Promise<unknown> | null>(null);
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [properties, setProperties] = useState(given);

  const [mode, setMode] = useState<Mode>('edit');
  /** Which side a phone shows. */
  const [side, setSide] = useState<Side>('panel');
  /** What the control in use sets in the lease. */
  const [shows, setShows] = useState('');
  /** Somebody asked to publish it, so what is wrong is pointed out. */
  const [tried, setTried] = useState(false);

  /* ---------- Saving and publishing ---------- */

  const save = useCallback(
    async (next: TemplateContent): Promise<SaveOutcome<EditableTemplate>> => {
      // A publish moves the revision on, so a save made meanwhile waits for it.
      await publishing.current;
      const result = await saveTemplateDraftAction(id, next, revision.current);
      if ('error' in result || 'conflict' in result) return result;
      revision.current = result.revision;
      setHasDraft(result.hasDraft);
      return { ok: true };
    },
    [id],
  );
  const autosave = useAutosave<TemplateContent, EditableTemplate>(content, save);
  const { flush, adopt, overwrite, conflict } = autosave;

  const newest = useRef(content);
  useEffect(() => {
    newest.current = content;
  }, [content]);

  const found = useMemo(() => contentProblems(content), [content]);
  const problems = useMemo(() => (tried ? found : []), [tried, found]);
  // Reading every clause again can wait until typing pauses.
  const settled = useDeferredValue(content);
  // An empty lease leaves everything out, so it has nothing to tell yet.
  const conflicts = useMemo(
    () => (settled.items.length ? templateConflicts(settled) : []),
    [settled],
  );

  /* ---------- The wording ---------- */

  const { values, labels, defaultFees } = content;
  const at = useMemo(() => new Set(shows.split(' ').filter(Boolean)), [shows]);
  const read = useMemo(() => {
    const own = chipLook({ values, labels, defaultFees });
    return (key: string) => ({ ...own(key), at: at.has(key) });
  }, [values, labels, defaultFees, at]);
  const onPaper = useCallback(
    () =>
      flushSync(() => {
        setMode('edit');
        setSide('paper');
      }),
    [],
  );
  const wording = useWording({
    templateId: id,
    content,
    problems,
    change,
    undo,
    redo,
    read,
    onPaper,
  });
  const { clauses } = wording;
  const { canvas, scrolling, inView, scrollTo, afterEdit } = clauses;

  const show = useCallback((token: string) => {
    flushSync(() => {
      setMode('edit');
      setSide('panel');
    });
    return focusControl(panel.current, token);
  }, []);

  useEffect(() => {
    if (!ready) return;
    const name = panel.current?.querySelector<HTMLInputElement>('[data-shows="name"] input');
    // The first thing a new one needs is its name.
    const first = (/^Untitled lease/.test(template.content.name) && name) || heading.current;
    first?.focus({ preventScroll: true });
    if (first === name) name?.select();
  }, [ready, template]);

  function switchTo(next: Mode) {
    wording.dismiss();
    clauses.holdOutline();
    // Stay on the clause that was being read. Another version has to be loaded first.
    afterEdit(inView ? () => scrollTo(inView) || next !== 'versions' : null);
    flushSync(() => {
      setShows('');
      setMode(next);
      setSide(next === 'preview' ? 'paper' : 'panel');
    });
    toggle.current?.focus({ preventScroll: true });
    // On a phone it is in the menu while editing.
    if (document.activeElement !== toggle.current) heading.current?.focus({ preventScroll: true });
  }

  /** To where a problem is settled. */
  function lead({ part, itemId }: ContentProblem) {
    if (itemId) return wording.seek(itemId, part === 'title' ? 'title' : 'end');
    if (part === 'name') return void show('name');
    if (part !== 'clauses') return void show(usualField(part));
    onPaper();
    const add = canvas.current?.querySelector<HTMLElement>('[data-add="CLAUSE"]');
    add?.scrollIntoView({ block: 'center' });
    add?.focus({ preventScroll: true });
  }

  async function publish(anyway: boolean) {
    if (busy) return;
    flushSync(() => setTried(true));
    if (found.length) return lead(found[0]);
    if (!anyway && templateConflicts(content).length) return void show('conflicts');
    setBusy(true);
    try {
      // The page says why it could not be saved.
      if (!(await flush())) return;
      const request = publishTemplateAction(id, revision.current);
      publishing.current = request.catch(() => undefined);
      const result = await request;
      if ('error' in result) toast.error(result.error);
      else if ('problems' in result) lead(result.problems[0]);
      else if ('conflict' in result) toast.error('This template changed. Try again.');
      else {
        revision.current = result.template.revision;
        setVersion(result.template.version);
        setHasDraft(!sameContent(newest.current, result.template.content));
        setTried(false);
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

  /* ---------- Reading it, and what it was before ---------- */

  const preview = usePreview(content);
  const versions = useVersions(id, mode === 'versions', version);
  /** A version's wording under the name the template has now. */
  const older = versions.content && { ...versions.content, name: content.name };
  const restorable = older !== null && !sameContent(older, content);

  function restore() {
    if (!older) return;
    change(() => older);
    switchTo('edit');
    toast.success(`Version ${versions.selected} restored`);
  }

  /* ---------- Leaving ---------- */

  const exit = `/leases/templates?template=${encodeURIComponent(id)}`;
  async function close(event: MouseEvent) {
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    if (await flush()) load(exit);
    else setLeaving(true);
  }

  function onKeyDown(event: KeyboardEvent) {
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
    const key = event.key.toLowerCase();
    if (key === 's') {
      event.preventDefault();
      void flush();
      return;
    }
    if (mode !== 'edit' || (key !== 'z' && key !== 'y')) return;
    if ((event.target as HTMLElement).closest('input[type="search"], [role="combobox"], dialog'))
      return;
    event.preventDefault();
    if (key === 'y' || event.shiftKey) wording.forward();
    else wording.back();
  }

  /* ---------- The page ---------- */

  const unsaved = autosave.status === 'failed' || autosave.status === 'conflict';
  const status = unsaved
    ? 'Not saved'
    : busy
      ? 'Publishing…'
      : autosave.status === 'saved'
        ? 'Saved'
        : 'Saving…';
  const unpublished = !version || hasDraft || autosave.status !== 'saved';
  const editing = mode === 'edit';
  const flagged = new Map<string, 'bad' | 'warn'>([
    ...conflicts.flatMap(({ sides }) =>
      sides.flatMap(({ itemId }) => (itemId ? [[itemId, 'warn'] as const] : [])),
    ),
    ...problems.flatMap(({ itemId }) => (itemId ? [[itemId, 'bad'] as const] : [])),
  ]);
  const shown = editing
    ? content.items
    : mode === 'preview'
      ? preview.terms
      : (versions.content?.items ?? []);

  const follow = (event: { target: EventTarget }) => {
    const control = (event.target as Element).closest('[data-shows]');
    if (control) setShows(control.getAttribute('data-shows') ?? '');
  };
  const contents = (
    <Fold name="Contents" says={shown.length === 1 ? '1 clause' : `${shown.length} clauses`}>
      <Contents
        items={shown}
        current={inView}
        flagged={flagged}
        onGo={(clause) => {
          flushSync(() => setSide('paper'));
          if (editing) clauses.setActive(clause);
          clauses.goTo(clause);
        }}
        {...(editing && {
          onPlace: (clause: string, index: number) =>
            wording.place(clause, (current) => placeItem(current, clause, index)),
          onMove: (clause: string, by: number) =>
            wording.place(clause, (current) => moveItem(current, clause, by)),
          onAdd: (section: TemplateSection, anchor: Element) =>
            wording.pick({ kind: 'clause', section, anchor }),
        })}
      />
    </Fold>
  );
  const undoing = [
    ['Undo', 'undo', canUndo, wording.back],
    ['Redo', 'redo', canRedo, wording.forward],
  ] as const;

  return (
    <div
      ref={root}
      className={ws.page}
      data-focus="own"
      role="region"
      aria-label="Lease template"
      inert={!ready}
      onKeyDown={onKeyDown}
    >
      <header className={ws.bar}>
        <a
          className={cx('btn btn-secondary', look.square)}
          href={exit}
          aria-label="Close"
          onClick={(event) => void close(event)}
        >
          <Icon name="close" />
        </a>
        <h1 className={ws.name} tabIndex={-1} ref={heading}>
          <b>{content.name.trim() || 'Untitled lease'}</b> <span>{stateName(content.state)}</span>
        </h1>
        <div className={cx(ws.history, styles.wide)}>
          {undoing.map(([label, icon, can, go]) => (
            <button
              key={label}
              type="button"
              className={look.ghost}
              aria-label={label}
              title={label}
              disabled={!can || !editing}
              onClick={go}
            >
              <Icon name={icon} size={18} />
            </button>
          ))}
        </div>
        <span
          className={cx(ws.status, styles.status)}
          role="status"
          data-tone={unsaved ? 'bad' : undefined}
        >
          {status === 'Saved' && <Icon name="check" size={16} weight={2} />}
          {status}
        </span>
        {editing && (
          <MoreMenu className={version ? undefined : styles.narrow}>
            {undoing.map(([label, , can, go]) => (
              <li key={label} className={styles.narrow}>
                <button type="button" disabled={!can} onClick={go}>
                  {label}
                </button>
              </li>
            ))}
            <li className={styles.narrow}>
              <button type="button" onClick={() => switchTo('preview')}>
                Preview
              </button>
            </li>
            {version > 0 && (
              <li>
                <button type="button" onClick={() => switchTo('versions')}>
                  Versions
                </button>
              </li>
            )}
          </MoreMenu>
        )}
        <button
          ref={toggle}
          type="button"
          className={cx('btn btn-secondary', editing && styles.wide)}
          onClick={() => switchTo(editing ? 'preview' : 'edit')}
        >
          {editing ? 'Preview' : 'Edit'}
        </button>
        {mode === 'versions' ? (
          <button
            type="button"
            className="btn btn-primary"
            disabled={!restorable}
            onClick={restore}
          >
            Restore
          </button>
        ) : unpublished ? (
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={() => void publish(false)}
          >
            Publish
          </button>
        ) : (
          <a className="btn btn-primary" href={`/leases/new?template=${encodeURIComponent(id)}`}>
            Use
          </a>
        )}
      </header>

      {conflict && (
        <div className={ws.banner} role="alert">
          <Icon name="alert" />
          <strong>{conflict.savedBy ?? 'Someone else'} also changed this template</strong>
          <button type="button" className="btn btn-secondary" onClick={() => takeTheirs(conflict)}>
            Load theirs
          </button>
          <button type="button" className="btn btn-primary" onClick={() => keepMine(conflict)}>
            Keep mine
          </button>
        </div>
      )}
      {autosave.status === 'failed' && (
        <div className={ws.banner} role="alert">
          <Icon name="alert" />
          <strong>{autosave.error}</strong>
          <button type="button" className="btn btn-secondary" onClick={() => void flush()}>
            Retry
          </button>
        </div>
      )}
      {mode === 'versions' && versions.error && (
        <div className={ws.banner} role="alert">
          <Icon name="alert" />
          <strong>{versions.error}</strong>
        </div>
      )}

      <div className={styles.which}>
        <div className={cx(look.seg, look.wide)} role="group" aria-label="Show">
          {(
            [
              ['panel', BESIDE[mode]],
              ['paper', 'Lease'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={side === key}
              onClick={() => setSide(key)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className={cx(ws.sides, styles.both)} data-side={side === 'panel' ? 'terms' : 'paper'}>
        <div
          ref={canvas}
          className={cx(ws.desk, styles.desk)}
          {...scrolling}
          // Nothing in it takes focus then, so it does, for the keyboard to scroll it.
          {...(!editing && { tabIndex: 0, role: 'region', 'aria-label': 'Lease' })}
        >
          {editing && (
            <Paper
              content={content}
              conflicts={conflicts}
              problems={problems}
              wording={wording}
              read={read}
              at={at}
            />
          )}
          {mode === 'preview' && <PreviewSheet content={content} preview={preview} />}
          {mode === 'versions' && versions.content && <TemplateSheet content={versions.content} />}
        </div>
        <aside
          ref={panel}
          className={cx(ws.panel, styles.panel)}
          aria-label={BESIDE[mode]}
          onFocusCapture={follow}
          onClickCapture={follow}
          onBlurCapture={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setShows('');
          }}
        >
          {mode === 'preview' && (
            <>
              <PreviewOptions content={content} preview={preview} />
              {contents}
            </>
          )}
          {mode === 'versions' && (
            <>
              <VersionList
                versions={versions}
                current={version}
                onSelect={(picked) => {
                  versions.select(picked);
                  setSide('paper');
                }}
              />
              {versions.content && contents}
            </>
          )}
          {editing && (
            <>
              {problems.length > 0 && (
                <section className={styles.sec} aria-label="To finish">
                  <h2>To finish</h2>
                  <ul className={styles.todo}>
                    {problems.map((problem) => (
                      <li key={`${problem.itemId}:${problem.part}`}>
                        <button type="button" onClick={() => lead(problem)}>
                          <span>{says(problem, content)}</span>
                          <Icon name="right" size={16} weight={2} />
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {conflicts.length > 0 && (
                <section className={styles.sec} data-shows="conflicts" aria-label="Conflicts">
                  <h2>Conflicts</h2>
                  <ConflictList conflicts={conflicts} look={read} {...wording.conflictActions}>
                    {tried && (
                      <button
                        type="button"
                        className="btn btn-secondary"
                        disabled={busy}
                        onClick={() => void publish(true)}
                      >
                        Publish anyway
                      </button>
                    )}
                  </ConflictList>
                </section>
              )}
              {hasOldPartyNames(content) && (
                <div className={styles.sec}>
                  <p className={styles.note}>
                    <span>This wording says Lessor and Lessee</span>
                    <button
                      type="button"
                      className={look.text}
                      onClick={() => change(withModernPartyNames)}
                    >
                      Use Landlord and Tenant
                    </button>
                  </p>
                </div>
              )}
              <Terms content={content} change={change} problems={problems} wording={wording} />
              <MoreFees content={content} change={change} problems={problems} />
              <Values content={content} change={change} />
              {contents}
              {properties.length > 0 && (
                <Fold
                  name="Properties"
                  says={saysUsers(usersOf(id, properties), properties.length)}
                >
                  {version ? (
                    <Properties
                      template={{ id, state: content.state }}
                      properties={properties}
                      reload={async () => {
                        try {
                          setProperties((await loadTemplatesAction()).properties);
                        } catch {
                          toast.error('The properties could not be loaded.');
                        }
                      }}
                    />
                  ) : (
                    <p className={styles.quiet}>Publish it first</p>
                  )}
                </Fold>
              )}
              <p className={cx(styles.sec, look.mute, look.small)}>
                {stateLaw(content.state)
                  ? `${stateName(content.state)} rules checked ${LAW_CHECKED}. `
                  : ''}
                Have a local attorney review your lease.
              </p>
            </>
          )}
        </aside>
      </div>

      {wording.pickers}
      <ConfirmDialog
        open={leaving}
        onClose={() => setLeaving(false)}
        title="Leave without saving?"
        description="Your latest changes did not reach the server."
        confirmLabel="Leave"
        onConfirm={() => load(exit)}
      />
    </div>
  );
}
