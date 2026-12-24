'use client';

import Link from 'next/link';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import { saveLeaseDraftAction, startLeaseAction } from '@/app/(manager)/leases/new/actions';
import type { OwnerChoice } from '@/app/(manager)/owners/actions';
import { HomeArt, type HomeKind } from '@/components/art/HomeArt';
import { ConfirmDialog, Dialog, cx } from '@/components/ui';
import { Dots } from '@/components/ui/Dots';
import { DeleteDraftButton } from '@/components/lease-create/DeleteDraftButton';
import { leaseLook } from '@/components/lease-document/LeaseSheet';
import { useAutosave, type SaveOutcome } from '@/components/lease-document/useAutosave';
import { useHistory } from '@/components/lease-document/useHistory';
import { useMedia } from '@/components/lease-document/useMedia';
import ws from '@/components/lease-document/workspace.module.css';
import {
  landlordProblem,
  signingAs,
  type EmailedSigner,
  type LandlordSigner,
} from '@/lib/esign/signers';
import { agreementOf } from '@/lib/lease-create/agreement';
import type { DraftSnapshot } from '@/lib/lease-create/drafts';
import { settle } from '@/lib/lease-create/draft-model';
import { leaseSummary } from '@/lib/lease-create/lease-summary';
import type { TemplateDefinition } from '@/lib/lease-create/templates';
import { STEP, WIZARD_STEPS, type TenantOption, type WizardDraft } from '@/lib/lease-create/types';
import { validateStep } from '@/lib/lease-create/validation';
import { VALUE_SOURCES } from '@/lib/lease-create/value-sources';
import { parseLeaseDate } from '@/lib/leases/core';
import type { SavedOwner } from '@/lib/owners/service';
import { AgreementStep, type AgreementHandle } from './AgreementStep';
import { DetailsStep } from './DetailsStep';
import type { LeaseFile } from './Files';
import { LeasePreview } from './LeasePreview';
import { PeopleStep, type ApplicantOption } from './PeopleStep';
import { RentStep } from './RentStep';
import { ReviewStep, type Signer, type Unfinished } from './ReviewStep';
import { Road } from './Road';
import { Started } from './Started';
import { TermStep } from './TermStep';
import { Glyph } from './icons';
import { STEP_LOOKS } from './step-looks';
import styles from './lease-builder.module.css';
import { useBuilderShell } from './useBuilderShell';

export type LeaseBuilderProps = {
  /** Property and unit, "Maple Court · Unit 3A". */
  placeLabel: string;
  property: { id: string; name: string };
  homeKind?: HomeKind;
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
  step: number;
  furthestStep: number;
  /** When the draft was last saved; a newer copy on the server is never overwritten unasked. */
  savedAt: string | null;
  /** Sent for signature before, so it can't be deleted from here. */
  sent: boolean;
  files: LeaseFile[];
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
  backHref: string;
  /** Where Save and exit goes. */
  exitHref: string;
};

type Progress = { draft: WizardDraft; step: number; furthest: number };
type Outcome = { sent: boolean; message?: string; emailed?: EmailedSigner[] };

const CHECKED = [STEP.term, STEP.rent, STEP.people, STEP.details, STEP.agreement];
/** The part of the lease each step opens on. */
const OPENS_ON: Partial<Record<number, string>> = {
  [STEP.rent]: 'monthly_rent',
  [STEP.people]: 'tenant_names',
  [STEP.details]: 'PETS_ALLOWED NO_PETS',
};

export function LeaseBuilder(props: LeaseBuilderProps) {
  const { tenants, renewId } = props;
  const hydrated = useBuilderShell();
  const narrow = useMedia('(max-width: 1100px)');
  const { value: draft, change, undo, redo, canUndo, canRedo, reset } = useHistory(props.draft);
  const [step, setStep] = useState(props.step);
  const [furthest, setFurthest] = useState(Math.max(props.furthestStep, props.step));
  const [leaseId, setLeaseId] = useState(props.leaseId);
  const [files, setFiles] = useState(props.files);
  const [templates, setTemplates] = useState(props.templates);
  const [owner, setOwner] = useState(props.owner);
  /** Steps whose mistakes are pointed out while they are being fixed. */
  const [tried, setTried] = useState<ReadonlySet<number>>(new Set());
  /** What the control in use sets in the lease. */
  const [shows, setShows] = useState(OPENS_ON[props.step] ?? '');
  const [previewing, setPreviewing] = useState(false);
  const [leaving, setLeaving] = useState<string | null>(null);
  const [busy, setBusy] = useState<'leave' | 'start' | 'send' | null>(null);
  const [refused, setRefused] = useState('');
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  const heading = useRef<HTMLHeadingElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const attention = useRef<HTMLElement>(null);
  const agreementStep = useRef<AgreementHandle>(null);

  const update = useCallback(
    (patch: Partial<WizardDraft>) => {
      setRefused('');
      change((current) => settle({ ...current, ...patch }));
    },
    [change],
  );

  /* -------------------------------------------------------------------------------- Saving */

  const id = useRef(props.leaseId);
  const savedAt = useRef(props.savedAt);
  // A confirmed delete holds every write: a save after it would fail, one before it would be lost.
  const [deleting, setDeleting] = useState(false);
  const hold = useRef<{ released: Promise<void>; release: () => void } | null>(null);
  const onDeletePending = useCallback((pending: boolean) => {
    setDeleting(pending);
    if (pending && !hold.current) {
      let release = () => {};
      const released = new Promise<void>((resolve) => {
        release = resolve;
      });
      hold.current = { released, release };
    } else if (!pending) {
      hold.current?.release();
      hold.current = null;
    }
  }, []);

  const save = useCallback(
    async (progress: Progress): Promise<SaveOutcome<DraftSnapshot>> => {
      await hold.current?.released;
      const result = await saveLeaseDraftAction({
        leaseId: id.current,
        renewId,
        step: progress.step,
        furthestStep: progress.furthest,
        draft: progress.draft,
        basedOn: savedAt.current,
      });
      if ('conflict' in result) return result;
      if ('error' in result) return { error: result.error };
      savedAt.current = result.savedAt;
      if (!id.current) {
        id.current = result.leaseId;
        setLeaseId(result.leaseId);
        // Reloading the page picks up this lease instead of starting another.
        window.history.replaceState(
          null,
          '',
          `/leases/new?draft=${encodeURIComponent(result.leaseId)}`,
        );
      }
      return { ok: true };
    },
    [renewId],
  );

  const start = parseLeaseDate(draft.startDate);
  const end = parseLeaseDate(draft.endDate);
  const progress = useMemo<Progress>(() => ({ draft, step, furthest }), [draft, step, furthest]);
  const [opened] = useState(progress);
  // A lease is stored from its first valid dates on; until then there is nothing to save it as.
  const storable = leaseId !== null || (start !== null && end !== null && end >= start);
  const autosave = useAutosave<Progress, DraftSnapshot>(storable ? progress : opened, save);
  const { flush, adopt, overwrite, dispute, conflict } = autosave;

  function takeTheirs(theirs: DraftSnapshot) {
    savedAt.current = theirs.savedAt;
    adopt(progress);
    change(() => theirs.draft);
  }

  function keepMine(theirs: DraftSnapshot) {
    savedAt.current = theirs.savedAt;
    void overwrite();
  }

  /** Saves everything on the page. True once the lease is stored with all of it. */
  async function store(): Promise<boolean> {
    if (!(await flush())) return false;
    return Boolean(id.current) || 'ok' in (await save(progress).catch(() => ({ error: '' })));
  }

  /** Goes to another page once the lease is safe, or asks. */
  async function leave(href: string, keep: boolean) {
    if (busy || deleting) return;
    setBusy('leave');
    const untouched = !id.current && progress.draft === opened.draft;
    if ((untouched && !keep) || (await store())) return window.location.assign(href);
    setBusy(null);
    if (keep && !storable) go(STEP.term, true);
    else setLeaving(href);
  }
  const leaveBy = (href: string) => (event: MouseEvent) => {
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    void leave(href, false);
  };

  /* --------------------------------------------------------------------------------- Steps */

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
  const found = useMemo(
    () => CHECKED.map((index) => validateStep(index, draft, options)),
    [draft, options],
  );
  const failing = (index: number) =>
    index === STEP.review
      ? found.some((errors) => Object.keys(errors).length > 0)
      : Object.keys(found[index]).length > 0;
  const pointed = tried.has(step) || step < furthest;
  const errors = pointed && step !== STEP.review ? found[step] : {};

  /** Points at the first thing to fix once the page shows what is wrong. */
  const wanted = useRef(false);
  const [pointing, setPointing] = useState(0);
  const point = (...steps: number[]) => {
    wanted.current = true;
    setTried((current) => new Set([...current, ...steps]));
    setPointing((count) => count + 1);
  };

  function go(to: number, showProblems = false) {
    setShows(OPENS_ON[to] ?? '');
    setPreviewing(false);
    setRefused('');
    // Undo belongs to the agreement; it never reaches back into another step.
    reset(draft);
    setStep(to);
    setFurthest((reached) => Math.max(reached, to));
    if (showProblems) point(to);
  }

  function next() {
    if (failing(step)) point(step);
    else go(step + 1);
  }

  // A new step, or the confirmation, takes focus so its title is announced.
  useEffect(() => {
    if (!hydrated) return;
    if (wanted.current) {
      wanted.current = false;
      if (agreementStep.current) return agreementStep.current.point();
      const problem =
        form.current?.querySelector<HTMLElement>('[aria-invalid="true"]') ?? attention.current;
      if (problem) return problem.focus();
    }
    heading.current?.focus({ preventScroll: true });
    form.current?.scrollTo?.({ top: 0 });
  }, [step, hydrated, outcome, pointing]);

  // Coming back with the browser's Back button can restore the page as it was left.
  useEffect(() => {
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) setBusy(null);
    };
    window.addEventListener('pageshow', restored);
    return () => window.removeEventListener('pageshow', restored);
  }, []);

  const propertyQuery = (applicantId?: string) => {
    const query = new URLSearchParams({ propertyId: props.property.id, unitId: draft.unitId });
    if (applicantId) query.set('applicant', applicantId);
    return `/applications?${query}${applicantId ? '#selected-applicant' : ''}`;
  };

  /* ------------------------------------------------------------------------------- Signing */

  const selected = draft.tenantIds.flatMap((tenantId) =>
    tenants.filter((tenant) => tenant.id === tenantId),
  );
  const ordered = [...selected].sort(
    (a, b) => Number(b.id === draft.primaryTenantId) - Number(a.id === draft.primaryTenantId),
  );
  const signers: Signer[] = [
    ...ordered.map(({ id: tenantId, name, email, problem }) => ({
      id: tenantId,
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

  function chooseOwner({ owner: chosen, company }: OwnerChoice) {
    setOwner(chosen);
    // A lease for a property without an owner starts out in the name of the company.
    const named = draft.lessorName.trim();
    update({
      lessorEmail: chosen.email,
      ...(!named || named === company ? { lessorName: chosen.name } : {}),
    });
  }

  async function begin(send: boolean) {
    if (busy || deleting) return;
    setRefused('');
    if (failing(STEP.review)) return point(...CHECKED, STEP.review);
    const unable = send && signers.find((signer) => signer.problem);
    if (unable) {
      setRefused(`${unable.name}: ${unable.problem}.`);
      return point(STEP.review);
    }
    setBusy(send ? 'send' : 'start');
    try {
      if (!(await store()) || !id.current) return;
      const result = await startLeaseAction({
        leaseId: id.current,
        draft,
        send,
        basedOn: savedAt.current,
      });
      if ('conflict' in result) return dispute(result.conflict);
      if (result.ok) {
        const { sent, message, emailed } = result;
        return setOutcome({ sent, message, emailed });
      }
      setRefused(result.message);
      point(STEP.review);
    } catch {
      setRefused('The lease may have started. Check its status before trying again.');
      point(STEP.review);
    } finally {
      setBusy(null);
    }
  }

  /* -------------------------------------------------------------------------------- Layout */

  const agreement = useMemo(() => agreementOf(draft), [draft]);
  const summary = useMemo(() => leaseSummary(draft), [draft]);
  /** Blanks that are gone once an earlier step is finished are not listed twice. */
  const listed = agreement?.blanks.some((key) => {
    const source = VALUE_SOURCES[key]?.step;
    return source === undefined || !failing(source);
  });
  const unfinished: Unfinished[] = found.flatMap((problems, index) => {
    const { blanks, ...others } = problems;
    const messages = [...(blanks && listed ? [blanks] : []), ...Object.values(others)];
    return [...new Set(messages)].map((message) => ({ message, step: index }));
  });
  const look = useMemo(
    () => leaseLook(draft.template, agreement?.context ?? { values: {} }),
    [draft.template, agreement],
  );
  const preview = (
    <LeasePreview
      summary={summary}
      terms={agreement?.terms.filter((term) => term.included) ?? []}
      look={look}
      shows={shows}
      signers={signers}
    />
  );

  const follow = (event: { target: EventTarget }) => {
    const control = (event.target as Element).closest('[data-shows]');
    if (control) setShows(control.getAttribute('data-shows') ?? '');
  };
  const shared = { draft, update, errors };
  const content = [
    <TermStep
      key="term"
      {...shared}
      sourceEnd={props.sourceEnd}
      sourceMonthly={props.sourceMonthly}
    />,
    <RentStep key="rent" {...shared} today={props.today} />,
    <PeopleStep
      key="people"
      {...shared}
      tenants={tenants}
      applicants={props.applicants}
      notice={props.notice}
      noticeApplicantId={props.noticeApplicantId}
      applicationsHref={propertyQuery}
      onReviewApplicants={(href) => void leave(href, true)}
    />,
    <DetailsStep key="details" {...shared} />,
    null,
    <ReviewStep
      key="review"
      draft={draft}
      update={update}
      unfinished={unfinished}
      refused={refused}
      attention={attention}
      signers={signers}
      ownerEmail={owner?.email}
      property={props.property}
      owners={props.owners ?? []}
      onOwner={chooseOwner}
      // Beside the form, the lease itself opens with what is due.
      charges={narrow ? props.today : null}
      leaseId={leaseId}
      files={files}
      onFiles={setFiles}
      onGo={(to) => go(to, true)}
    />,
  ][step];

  const stepLook = STEP_LOOKS[step];
  const unsaved = autosave.status === 'failed' || autosave.status === 'conflict';
  const working = deleting || busy !== null || autosave.status !== 'saved';
  const [status, tone] = outcome
    ? [outcome.sent ? 'Awaiting signatures' : 'Active', 'ok']
    : unsaved
      ? ['Not saved', 'bad']
      : deleting
        ? ['Deleting…', 'busy']
        : busy === 'send'
          ? ['Sending…', 'busy']
          : busy === 'start'
            ? ['Starting…', 'busy']
            : working
              ? ['Saving…', 'busy']
              : leaseId
                ? ['Draft saved', 'draft']
                : ['Not saved yet', 'idle'];

  function onKeyDown(event: KeyboardEvent) {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || outcome) return;
    const key = event.key.toLowerCase();
    if (key === 's') {
      event.preventDefault();
      if (storable) void flush();
      return;
    }
    if (step !== STEP.agreement || (key !== 'z' && key !== 'y')) return;
    if ((event.target as HTMLElement).closest('input[type="search"], [role="combobox"], dialog'))
      return;
    event.preventDefault();
    if (key === 'y' || event.shiftKey) redo();
    else undo();
  }

  return (
    <div
      className={ws.page}
      data-focus="own"
      data-hue={outcome ? 'blue' : stepLook.hue}
      role="region"
      aria-label="Create lease"
      inert={!hydrated}
      onKeyDown={onKeyDown}
    >
      <header className={cx(ws.bar, styles.bar)}>
        <Link
          className={ws.back}
          href={props.backHref}
          aria-label="Back to property leases"
          onClick={outcome ? undefined : leaveBy(props.backHref)}
        >
          <Glyph name="back" />
        </Link>
        <span className={ws.homeTile} aria-hidden="true">
          <HomeArt seed={props.property.id} kind={props.homeKind} />
        </span>
        <div className={styles.identity}>
          <h1>
            <Dots items={props.placeLabel} />
          </h1>
          <p>
            <span className={styles.kind}>{renewId ? 'Renewal' : 'New lease'}</span>
            <span className={cx(ws.status, styles.status)} data-tone={tone} role="status">
              {status}
            </span>
          </p>
        </div>
        {!outcome && (
          <nav className={styles.nav} aria-label="Lease steps">
            <ol className={styles.steps}>
              {WIZARD_STEPS.map((label, index) => {
                const current = index === step;
                const seen = !current && index <= furthest && index !== STEP.review;
                const problem = seen && failing(index);
                return (
                  <li key={label}>
                    <button
                      type="button"
                      className={styles.step}
                      aria-current={current ? 'step' : undefined}
                      data-hue={STEP_LOOKS[index].hue}
                      data-state={problem ? 'open' : seen ? 'done' : undefined}
                      disabled={busy !== null || deleting}
                      onClick={() => {
                        if (!current) go(index);
                      }}
                    >
                      <span className={styles.stepIcon}>
                        <Glyph name={seen && !problem ? 'check' : STEP_LOOKS[index].icon} />
                      </span>
                      <span>{label}</span>
                      {seen && (
                        <span className={ws.srOnly}>{problem ? ', to finish' : ', done'}</span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ol>
            <Road
              step={step}
              done={WIZARD_STEPS.map(
                (_, index) => index <= furthest && index !== STEP.review && !failing(index),
              )}
            />
          </nav>
        )}
        {!outcome && (
          <div className={styles.actions}>
            {leaseId && !props.sent && (
              <DeleteDraftButton
                leaseId={leaseId}
                placeLabel={props.placeLabel}
                tenantName={ordered[0]?.name}
                renewal={Boolean(renewId)}
                fileCount={files.length}
                text={null}
                className={styles.delete}
                disabled={busy !== null}
                onPendingChange={onDeletePending}
              />
            )}
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              aria-label="Save and exit"
              disabled={busy !== null || deleting}
              onClick={() => void leave(props.exitHref, true)}
            >
              <span className={styles.wide}>Save and exit</span>
              <span className={styles.short}>Exit</span>
            </button>
          </div>
        )}
      </header>

      {conflict && (
        <div className={cx(ws.banner, styles.strip)} role="alert" data-tone="warn">
          <Glyph name="alert" />
          <strong>Someone else also changed this lease</strong>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => takeTheirs(conflict)}
          >
            Load theirs
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => keepMine(conflict)}
          >
            Keep mine
          </button>
        </div>
      )}
      {autosave.status === 'failed' && (
        <div className={cx(ws.banner, styles.strip)} role="alert" data-tone="bad">
          <Glyph name="alert" />
          <strong>{autosave.error}</strong>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void flush()}>
            Retry
          </button>
        </div>
      )}

      {outcome && leaseId ? (
        <Started
          leaseId={leaseId}
          {...outcome}
          signers={signers}
          heading={heading}
          onSent={(emailed) => setOutcome({ sent: true, emailed })}
        />
      ) : (
        <>
          {step === STEP.agreement ? (
            <div className={styles.fill} inert={busy !== null || deleting}>
              <h2 id="step-title" className={ws.srOnly} tabIndex={-1} ref={heading}>
                {WIZARD_STEPS[step]}
              </h2>
              <AgreementStep
                ref={agreementStep}
                draft={draft}
                agreement={agreement}
                summary={summary}
                change={change}
                undo={undo}
                redo={redo}
                canUndo={canUndo}
                canRedo={canRedo}
                tried={pointed}
                templates={templates}
                onTemplates={(added) => setTemplates((list) => [...list, added])}
                onGo={(to) => go(to, true)}
              />
            </div>
          ) : (
            <div className={styles.columns} inert={busy !== null || deleting}>
              <form
                ref={form}
                id="lease-step"
                className={styles.form}
                noValidate
                onSubmit={(event) => {
                  event.preventDefault();
                  if (step < STEP.review) next();
                }}
                onFocusCapture={follow}
                onClickCapture={follow}
              >
                <div className={styles.formInner}>
                  <header className={styles.stepHead}>
                    <span key={step} className={styles.stepTile} aria-hidden="true">
                      <Glyph name={stepLook.icon} />
                    </span>
                    <h2 id="step-title" tabIndex={-1} ref={heading}>
                      {WIZARD_STEPS[step]}
                    </h2>
                  </header>
                  {content}
                </div>
              </form>
              {!narrow && preview}
            </div>
          )}

          <footer className={styles.foot} data-last={step === STEP.review || undefined}>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={step === 0 || busy !== null || deleting}
              onClick={() => go(step - 1)}
            >
              Back
            </button>
            {narrow && step !== STEP.agreement && (
              <button type="button" className="btn btn-ghost" onClick={() => setPreviewing(true)}>
                Preview
              </button>
            )}
            <span className={styles.gap} />
            {step < STEP.review ? (
              <button
                // Enter in a field does the same.
                {...(step === STEP.agreement
                  ? { type: 'button', onClick: next }
                  : { type: 'submit', form: 'lease-step' })}
                className={cx('btn btn-primary', styles.main)}
                disabled={busy !== null || deleting}
              >
                Continue
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={busy !== null || deleting}
                  onClick={() => void begin(false)}
                >
                  Start without sending
                </button>
                <button
                  type="button"
                  className={cx('btn btn-primary', styles.main)}
                  disabled={busy !== null || deleting}
                  onClick={() => void begin(true)}
                >
                  {busy === 'send' ? 'Sending…' : 'Start and send for signature'}
                </button>
              </>
            )}
          </footer>
        </>
      )}

      {narrow && (
        <Dialog
          open={previewing}
          onClose={() => setPreviewing(false)}
          title="Preview"
          size="lg"
          className={styles.previewDialog}
        >
          {previewing && preview}
        </Dialog>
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
