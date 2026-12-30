'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import { flushSync } from 'react-dom';
import { ChangeHomeDialog } from '@/app/(manager)/leases/ChangeHome';
import { startLeaseAction } from '@/app/(manager)/leases/new/actions';
import type { OwnerChoice } from '@/app/(manager)/owners/actions';
import { DeleteDraftDialog } from '@/components/lease-create/DeleteDraftButton';
import { ConflictList } from '@/components/lease-document/Conflicts';
import { LeaseSheet, leaseLook } from '@/components/lease-document/LeaseSheet';
import { ValueField } from '@/components/lease-document/ValueField';
import { useHistory } from '@/components/lease-document/useHistory';
import ws from '@/components/lease-document/workspace.module.css';
import { MoreMenu } from '@/components/look/Panel';
import { useCover } from '@/components/look/cover';
import look from '@/components/look/look.module.css';
import { ChooseOwner } from '@/components/owners/ChooseOwner';
import { Icon } from '@/components/shell/Icons';
import { load } from '@/components/shell/go';
import { ConfirmDialog, Dialog, cx, useToast } from '@/components/ui';
import { landlordProblem, signingAs, type LandlordSigner } from '@/lib/esign/signers';
import { agreementOf } from '@/lib/lease-create/agreement';
import { settle } from '@/lib/lease-create/draft-model';
import { resetTerms, revertTerms, setTermValue } from '@/lib/lease-create/lease-edits';
import { leaseSummary } from '@/lib/lease-create/lease-summary';
import type { TemplateDefinition } from '@/lib/lease-create/templates';
import type { TenantOption, WizardDraft } from '@/lib/lease-create/types';
import { stateName } from '@/lib/lease-create/us-states';
import { parseLeaseDate } from '@/lib/leases/core';
import type { SavedOwner } from '@/lib/owners/service';
import { Dates } from './Dates';
import { Files, type LeaseFile } from './Files';
import { Clauses, Home, Landlord, Living, Utilities } from './Living';
import { MonthlyCharges } from './MonthlyCharges';
import { Paper, isEmpty } from './Paper';
import { People, type ApplicantOption } from './People';
import { MoreFees, Rent } from './Rent';
import { SendDialog, type Signer } from './SendDialog';
import { Sent, type Outcome } from './Sent';
import { SaveAsTemplate, Template } from './Template';
import { Fold, focusControl } from './controls';
import { earlyErrors, problemsOf, type Problem } from './problems';
import { useSaving } from './useSaving';
import { useWording } from './useWording';
import { useValues, valueInput } from './values';
import styles from './editor.module.css';

export type LeaseEditorProps = {
  /** "Maple Court 3A". */
  place: string;
  /** The same as lists show it: "Maple Court · Unit 3A". */
  placeLabel: string;
  property: { id: string; name: string };
  /** Signs for the landlord. */
  owner: LandlordSigner | null;
  /** Who can be made the property's owner while it has none. */
  owners?: SavedOwner[];
  tenants: TenantOption[];
  applicants?: ApplicantOption[];
  templates: TemplateDefinition[];
  leaseId: string | null;
  renewId: string | null;
  draft: WizardDraft;
  /** When the draft was last saved. */
  savedAt: string | null;
  /** Sent for signature before, so it can't be deleted from here. */
  sent: boolean;
  files: LeaseFile[];
  /** How many notes are about it. */
  noteCount?: number;
  /** The day the lease being renewed ends. */
  sourceEnd?: string;
  /** The lease being renewed goes from month to month. */
  sourceMonthly?: boolean;
  /** Active leases of this home, as dates. */
  taken?: { startDate: string; endDate: string }[];
  /** About an applicant this lease was started for. */
  notice?: string;
  noticeApplicantId?: string;
  today: string;
  /** Where closing it leads. */
  exitHref: string;
};

const SIDES = [
  ['terms', 'Terms'],
  ['paper', 'Lease'],
] as const;

/** A lease on one page: the paper, and beside it what it says about this home and these tenants. */
export function LeaseEditor(props: LeaseEditorProps) {
  const { renewId, place } = props;
  const toast = useToast();
  const root = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const panel = useRef<HTMLElement>(null);
  const ready = useCover(root);
  const { value: draft, change, undo, redo, canUndo, canRedo } = useHistory(props.draft);
  const saving = useSaving({ draft, change, given: props, renewId });
  const { leaseId, conflict, deleting } = saving;
  const [added, setAdded] = useState<TenantOption[]>([]);
  const tenants = useMemo(
    () => [
      ...props.tenants,
      ...added.filter(({ id }) => props.tenants.every((one) => one.id !== id)),
    ],
    [props.tenants, added],
  );
  const [files, setFiles] = useState(props.files);
  const [owner, setOwner] = useState(props.owner);
  /** Which side a phone shows. */
  const [side, setSide] = useState<'terms' | 'paper'>('terms');
  /** What the control in use sets in the lease. */
  const [shows, setShows] = useState('');
  /** Somebody asked to send it, so what is missing is pointed out. */
  const [tried, setTried] = useState(false);
  const [open, setOpen] = useState<'preview' | 'home' | 'send' | 'template' | 'delete' | null>(
    null,
  );
  const [leaving, setLeaving] = useState<string | null>(null);
  const [busy, setBusy] = useState<'leave' | 'print' | 'start' | 'send' | null>(null);
  const [refused, setRefused] = useState('');
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const working = busy !== null || deleting;

  const update = useCallback(
    (patch: Partial<WizardDraft>) => {
      setRefused('');
      // What is typed without a pause is one step to undo; a switch is one by itself.
      const typed = Object.values(patch).some((value) => typeof value === 'string');
      change(
        (current) => settle({ ...current, ...patch }),
        typed ? Object.keys(patch).sort().join() : undefined,
      );
    },
    [change],
  );

  useEffect(() => {
    if (ready) heading.current?.focus({ preventScroll: true });
  }, [ready]);
  // Coming back with the browser's Back button can restore the page as it was left.
  useEffect(() => {
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) setBusy(null);
    };
    window.addEventListener('pageshow', restored);
    return () => window.removeEventListener('pageshow', restored);
  }, []);

  /* ---------- The lease as it reads now ---------- */

  const agreement = useMemo(() => agreementOf(draft), [draft]);
  const summary = useMemo(() => leaseSummary(draft), [draft]);
  const at = useMemo(() => new Set(shows.split(' ').filter(Boolean)), [shows]);
  const read = useMemo(() => {
    const own = leaseLook(draft.template, agreement?.context ?? { values: {} });
    return (key: string) => ({ ...own(key), at: at.has(key) });
  }, [draft.template, agreement, at]);

  const onPaper = useCallback(() => flushSync(() => setSide('paper')), []);
  const show = useCallback((token: string) => {
    if (!panel.current?.querySelector(`[data-shows~="${token}"]`)) return false;
    flushSync(() => setSide('terms'));
    return focusControl(panel.current, token);
  }, []);
  const wording = useWording({
    draft,
    agreement,
    change,
    undo,
    redo,
    read,
    onPaper,
    onValue: show,
  });
  const values = useValues(agreement, draft.template?.id);
  const included = agreement?.terms.filter((term) => term.included) ?? [];
  const own = Object.keys(draft.termOverrides).length > 0;

  /* ---------- What is left to do ---------- */

  const options = useMemo(
    () => ({
      isRenewal: Boolean(renewId),
      renewalSourceEnd: parseLeaseDate(props.sourceEnd ?? ''),
      taken: (props.taken ?? []).flatMap((lease) => {
        const startDate = parseLeaseDate(lease.startDate);
        const endDate = parseLeaseDate(lease.endDate);
        return startDate && endDate ? [{ startDate, endDate }] : [];
      }),
    }),
    [renewId, props.sourceEnd, props.taken],
  );
  const problems = useMemo(
    () => problemsOf(draft, options, agreement?.blanks ?? []),
    [draft, options, agreement],
  );
  const errors = tried ? problems.errors : earlyErrors(draft, problems.errors);

  /** To where a problem is settled. */
  function lead({ key, token }: Problem) {
    if (key !== 'agreement') return void show(token);
    if (!agreement) return void show('template');
    const empty = included.find(isEmpty);
    if (!empty) return void show('ASSIGNED_PARKING');
    onPaper();
    wording.clauses.focusClause(empty.id, empty.title.trim() ? 'start' : 'title');
  }
  function point() {
    flushSync(() => {
      setOpen(null);
      setTried(true);
    });
    lead(problems.open[0]);
  }

  /* ---------- Leaving ---------- */

  /** Goes to another page once the lease is safe, or asks. */
  async function leave(href: string, keep: boolean) {
    if (working) return;
    const { untouched } = saving;
    setBusy('leave');
    if ((untouched && !keep) || (await saving.store())) return window.location.assign(href);
    setBusy(null);
    if (keep && !saving.storable) needsDates();
    else setLeaving(href);
  }
  /** Without its dates there is nothing to save a lease as. */
  function needsDates() {
    flushSync(() => setTried(true));
    show(problems.errors.startDate ? 'start_date' : 'end_date');
  }
  /** What is printed is what was saved. The page for it opens first: later, browsers refuse to. */
  async function print() {
    if (working) return;
    if (!saving.storable) return needsDates();
    const page = window.open('about:blank', '_blank');
    setBusy('print');
    const stored = await saving.store();
    const { leaseId: saved } = saving.current();
    setBusy(null);
    if (stored && saved && page) page.location.replace(`/leases/${saved}/print`);
    else page?.close();
  }
  /** It takes along what is stored. Where nothing was entered yet, it starts again at another home. */
  async function move() {
    if (working) return;
    if (saving.untouched) {
      const query = new URLSearchParams(window.location.search);
      query.delete('property');
      // Said to be open, or an applicant's own home would be taken.
      query.set('unit', '');
      return void leave(`/leases/new?${query}`, false);
    }
    if (!saving.storable) return needsDates();
    if (await saving.store()) setOpen('home');
  }
  const close = (event: MouseEvent) => {
    if (outcome || event.button || event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    void leave(props.exitHref, false);
  };
  const applicationsHref = (applicantId?: string) => {
    const query = new URLSearchParams({ propertyId: props.property.id, unitId: draft.unitId });
    if (applicantId) query.set('applicant', applicantId);
    return `/applications?${query}${applicantId ? '#selected-applicant' : ''}`;
  };

  /* ---------- Signing ---------- */

  const chosen = draft.tenantIds
    .flatMap((id) => tenants.filter((tenant) => tenant.id === id))
    .sort(
      (a, b) => Number(b.id === draft.primaryTenantId) - Number(a.id === draft.primaryTenantId),
    );
  const signers: Signer[] = [
    ...chosen.map(({ id, name, email, problem }) => ({
      id,
      name,
      role: 'Tenant',
      email,
      problem: problem ?? null,
    })),
    {
      id: 'landlord',
      name: owner?.name ?? (draft.lessorName.trim() || 'Landlord'),
      role: signingAs('OWNER', owner?.name ?? draft.lessorName, draft.lessorName),
      email: owner?.email,
      landlord: true,
      problem: landlordProblem(owner, draft.lessorEmail),
      you: owner?.you,
    },
  ];

  function chooseOwner({ owner: picked, company }: OwnerChoice) {
    setOwner(picked);
    // A lease for a property without an owner starts out in the name of the company.
    const named = draft.lessorName.trim();
    update({
      lessorEmail: picked.email,
      ...(!named || named === company ? { lessorName: picked.name } : {}),
    });
  }

  function ask() {
    if (problems.open.length) return point();
    setRefused('');
    setOpen('send');
  }

  async function begin(send: boolean) {
    if (working) return;
    setRefused('');
    if (problems.open.length) return point();
    const unable = send && signers.find((signer) => signer.problem);
    if (unable) return setRefused(`${unable.name}: ${unable.problem}.`);
    setBusy(send ? 'send' : 'start');
    try {
      const stored = await saving.store();
      const { leaseId: started, basedOn } = saving.current();
      // The page says why it could not be saved.
      if (!stored || !started) return setOpen(null);
      const result = await startLeaseAction({ leaseId: started, draft, send, basedOn });
      if ('conflict' in result) {
        setOpen(null);
        return saving.dispute(result.conflict);
      }
      if (!result.ok) return setRefused(result.message);
      const { sent, message, emailed } = result;
      // The dialog gives the keyboard back as it closes; after that the news can have it.
      flushSync(() => setOpen(null));
      setOutcome({ sent, message, emailed });
    } catch {
      setRefused('The lease may have started. Check its status before trying again.');
    } finally {
      setBusy(null);
    }
  }

  function reset() {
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

  function onKeyDown(event: KeyboardEvent) {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || outcome) return;
    const key = event.key.toLowerCase();
    if (key === 's') {
      event.preventDefault();
      if (saving.storable) void saving.flush();
      return;
    }
    if (key !== 'z' && key !== 'y') return;
    if ((event.target as HTMLElement).closest('input[type="search"], [role="combobox"], dialog'))
      return;
    event.preventDefault();
    if (key === 'y' || event.shiftKey) wording.forward();
    else wording.back();
  }

  /* ---------- The page ---------- */

  const unsaved = saving.status === 'failed' || saving.status === 'conflict';
  // What became of it stands beside it.
  const status = outcome
    ? ''
    : unsaved
      ? 'Not saved'
      : deleting
        ? 'Deleting…'
        : busy === 'send'
          ? 'Sending…'
          : busy === 'start'
            ? 'Starting…'
            : busy || saving.status !== 'saved'
              ? 'Saving…'
              : leaseId
                ? 'Saved'
                : '';
  const sheet = <LeaseSheet summary={summary} terms={included} look={read} signers={signers} />;

  const follow = (event: { target: EventTarget }) => {
    const control = (event.target as Element).closest('[data-shows]');
    if (control) setShows(control.getAttribute('data-shows') ?? '');
  };
  const undoing = [
    ['Undo', 'undo', canUndo, wording.back],
    ['Redo', 'redo', canRedo, wording.forward],
  ] as const;
  const erasable = leaseId && !props.sent;
  const parts = { draft, update, errors };
  const fill = (keys: string[]) =>
    keys.map((key) => (
      <div key={key} data-shows={key}>
        <ValueField
          {...valueInput(draft, key)}
          onChange={(value) =>
            change((current) => setTermValue(current, key, value), `value:${key}`)
          }
        />
      </div>
    ));

  return (
    <div
      ref={root}
      className={ws.page}
      data-focus="own"
      role="region"
      aria-label="Create lease"
      inert={!ready}
      onKeyDown={onKeyDown}
    >
      <header className={ws.bar}>
        <a
          className={cx('btn btn-secondary', look.square)}
          href={props.exitHref}
          aria-label="Close"
          onClick={close}
        >
          <Icon name="close" />
        </a>
        <h1 className={ws.name} tabIndex={-1} ref={heading}>
          <b>{place}</b> <span>{draft.tenantNames}</span>
        </h1>
        {!outcome && (
          <div className={cx(ws.history, styles.wide)}>
            {undoing.map(([label, icon, can, go]) => (
              <button
                key={label}
                type="button"
                className={look.ghost}
                aria-label={label}
                title={label}
                disabled={!can || working}
                onClick={go}
              >
                <Icon name={icon} size={18} />
              </button>
            ))}
          </div>
        )}
        <span
          className={cx(ws.status, styles.status)}
          role="status"
          data-tone={unsaved ? 'bad' : undefined}
        >
          {status === 'Saved' && <Icon name="check" size={16} weight={2} />}
          {status}
        </span>
        {!outcome && (
          <>
            <div inert={working}>
              <MoreMenu>
                {undoing.map(([label, , can, go]) => (
                  <li key={label} className={styles.narrow}>
                    <button type="button" disabled={!can} onClick={go}>
                      {label}
                    </button>
                  </li>
                ))}
                <li className={styles.narrow}>
                  <button type="button" onClick={() => setOpen('preview')}>
                    Preview
                  </button>
                </li>
                <li>
                  <button type="button" onClick={() => void print()}>
                    Print
                  </button>
                </li>
                {own && (
                  <>
                    <li>
                      <button type="button" onClick={() => setOpen('template')}>
                        Save as template
                      </button>
                    </li>
                    <li>
                      <button type="button" onClick={reset}>
                        Reset to template
                      </button>
                    </li>
                  </>
                )}
                {!renewId && (
                  <li>
                    <button type="button" onClick={() => void move()}>
                      Change home
                    </button>
                  </li>
                )}
                {erasable && (
                  <li>
                    <button type="button" onClick={() => setOpen('delete')}>
                      Delete draft
                    </button>
                  </li>
                )}
              </MoreMenu>
            </div>
            <button
              type="button"
              className={cx('btn btn-secondary', styles.wide)}
              onClick={() => setOpen('preview')}
            >
              Preview
            </button>
            <button type="button" className="btn btn-primary" disabled={working} onClick={ask}>
              Send to sign
            </button>
          </>
        )}
      </header>

      {conflict && (
        <div className={ws.banner} role="alert">
          <Icon name="alert" />
          <strong>Someone else also changed this lease</strong>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => saving.takeTheirs(conflict)}
          >
            Load theirs
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => saving.keepMine(conflict)}
          >
            Keep mine
          </button>
        </div>
      )}
      {saving.status === 'failed' && (
        <div className={ws.banner} role="alert">
          <Icon name="alert" />
          <strong>{saving.error}</strong>
          <button type="button" className="btn btn-secondary" onClick={() => void saving.flush()}>
            Retry
          </button>
        </div>
      )}

      {outcome && leaseId ? (
        <div className={cx(ws.sides, styles.both)} data-side="terms">
          <div className={cx(ws.desk, styles.desk)} role="group" aria-label="Lease" tabIndex={0}>
            {sheet}
          </div>
          <aside className={cx(ws.panel, styles.panel)} aria-label="Signing">
            <Sent
              // Sending it later is news again.
              key={outcome.paper ? 'paper' : String(outcome.sent)}
              leaseId={leaseId}
              outcome={outcome}
              signers={signers}
              onSent={(emailed) => setOutcome({ sent: true, emailed })}
              onPaper={() => setOutcome({ sent: false, paper: true })}
            />
          </aside>
        </div>
      ) : (
        <>
          <div className={styles.which}>
            <div className={cx(look.seg, look.wide)} role="group" aria-label="Show">
              {SIDES.map(([key, label]) => (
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
          <div className={cx(ws.sides, styles.both)} data-side={side} inert={working}>
            <Paper
              draft={draft}
              agreement={agreement}
              summary={summary}
              signers={signers}
              wording={wording}
              read={read}
              at={at}
              tried={tried}
              onValue={show}
            />
            <aside
              ref={panel}
              className={cx(ws.panel, styles.panel)}
              aria-label="Terms"
              onFocusCapture={follow}
              onClickCapture={follow}
              onBlurCapture={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget)) setShows('');
              }}
            >
              {tried && problems.open.length > 0 && (
                <section className={styles.sec} aria-label="To finish">
                  <h2>To finish</h2>
                  <ul className={styles.todo}>
                    {problems.open.map((problem) => (
                      <li key={problem.message}>
                        <button type="button" onClick={() => lead(problem)}>
                          <span>{problem.message}</span>
                          <Icon name="right" size={16} weight={2} />
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {agreement && agreement.conflicts.length > 0 && (
                <section className={styles.sec} data-shows="conflicts" aria-label="Conflicts">
                  <h2>Conflicts</h2>
                  <ConflictList
                    conflicts={agreement.conflicts}
                    look={read}
                    {...wording.conflictActions}
                  />
                </section>
              )}
              {values.asked.length > 0 && (
                <section className={styles.sec} aria-label="To fill in">
                  <h2>To fill in</h2>
                  {fill(values.asked)}
                </section>
              )}
              <People
                {...parts}
                tenants={tenants}
                onNew={(tenant) => setAdded((before) => [...before, tenant])}
                applicants={props.applicants}
                notice={props.notice}
                noticeApplicantId={props.noticeApplicantId}
                applicationsHref={applicationsHref}
                onReview={(href) => void leave(href, true)}
              />
              <Dates {...parts} sourceEnd={props.sourceEnd} sourceMonthly={props.sourceMonthly} />
              <Rent {...parts} />
              <Living {...parts} agreement={agreement} change={change} />
              <Clauses
                draft={draft}
                update={update}
                agreement={agreement}
                change={change}
                wording={wording}
              />
              <Utilities draft={draft} update={update} />
              <MonthlyCharges {...parts} />
              <MoreFees {...parts} />
              <Home draft={draft} update={update} />
              <Landlord {...parts}>
                {!owner && (
                  <ChooseOwner
                    property={props.property}
                    owners={props.owners ?? []}
                    className={look.text}
                    onChosen={chooseOwner}
                  />
                )}
              </Landlord>
              {values.local.length > 0 && (
                <Fold name="Local rules" says={stateName(draft.propertyState)}>
                  {fill(values.local)}
                </Fold>
              )}
              {values.other.length > 0 && <Fold name="Other values">{fill(values.other)}</Fold>}
              {leaseId && (
                <Fold name="Files" says={files.length || 'None'}>
                  <Files leaseId={leaseId} files={files} onChange={setFiles} />
                </Fold>
              )}
              <Template draft={draft} change={change} templates={props.templates} />
            </aside>
          </div>
        </>
      )}

      {wording.pickers}
      <Dialog open={open === 'preview'} onClose={() => setOpen(null)} title="Preview" size="lg">
        {open === 'preview' && sheet}
      </Dialog>
      <SendDialog
        open={open === 'send'}
        onClose={() => busy || setOpen(null)}
        draft={draft}
        update={update}
        refused={refused}
        signers={signers}
        ownerEmail={owner?.email}
        property={props.property}
        owners={props.owners ?? []}
        onOwner={chooseOwner}
        today={props.today}
        files={files}
        busy={busy}
        onGo={(token) => {
          flushSync(() => setOpen(null));
          show(token);
        }}
        onStart={(send) => void begin(send)}
      />
      <SaveAsTemplate open={open === 'template'} onClose={() => setOpen(null)} draft={draft} />
      {leaseId && open === 'home' && (
        <ChangeHomeDialog
          leaseId={leaseId}
          place={place}
          close={() => setOpen(null)}
          done={() => {
            setOpen(null);
            setBusy('leave');
            // Everything the page knows is about the home it had.
            load(`/leases/new?draft=${encodeURIComponent(leaseId)}`);
          }}
        />
      )}
      {leaseId && !props.sent && (
        <DeleteDraftDialog
          open={open === 'delete'}
          onClose={() => setOpen(null)}
          leaseId={leaseId}
          placeLabel={props.placeLabel}
          tenantName={chosen[0]?.name}
          renewal={Boolean(renewId)}
          fileCount={files.length}
          noteCount={props.noteCount}
          returnTo="leasing"
          onPendingChange={saving.onDeletePending}
        />
      )}
      <ConfirmDialog
        open={leaving !== null}
        onClose={() => setLeaving(null)}
        title="Leave without saving?"
        description="Your latest changes did not reach the server."
        confirmLabel="Leave"
        onConfirm={() => {
          if (leaving) window.location.assign(leaving);
        }}
      />
    </div>
  );
}
