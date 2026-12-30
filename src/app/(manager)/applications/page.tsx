import Link from 'next/link';
import { EmptyState } from '@/components/RouteStates';
import { Avatar, Badge } from '@/components/ui/Badge';
import {
  SearchField,
  AutoSubmitSelect,
  Dots,
  EmailLink,
  NoticeToast,
  Steps,
  Tabs,
} from '@/components/ui';
import { SummaryBand } from '@/components/ui/SummaryBand';
import { applicationStatusLabels as labels, applicationStatusTone } from './status';
import { Pagination, pageFrom } from '@/components/ui/Pagination';
import { PageHeader } from '@/components/shell/PageHeader';
import { ScopeLine } from '@/components/workspace/ScopeLine';
import { scopeFilterFrom, unitScopeWhere } from '@/lib/workspace/scope';
import { db } from '@/lib/db/client';
import { requireArea } from '@/lib/auth/access';
import { usd } from '@/lib/homes/look';
import { homeName } from '@/lib/homes/plan';
import { dateInput } from '@/lib/leases/core';
import { dateIn, dayIn } from '@/lib/reader-day';
import { loadCompany } from '@/lib/company/load';
import { reportFacts, rulesOf } from '@/lib/leasing/applicants';
import { incomeTimes, shortOf } from '@/lib/leasing/steps';
import { toCents } from '@/lib/ledger/core';
import { letterOf, letterTo } from '@/lib/screening/decline';
import { reasonText } from '@/lib/screening/letter';
import { hasCurrentConsent, OPEN, OUTSIDE, type ApplicationStatus } from '@/lib/screening/policy';
import { applicationsRedirectUrl } from '@/lib/screening/redirect';
import { canOrderReport } from '@/lib/screening/review';
import { isSandboxEnabled } from '@/lib/providers/sandbox';
import {
  currentScreeningConsent,
  pipelineCounts,
  pipelineDetail,
  providerName,
  reviewSteps,
  screeningProviderStatus,
  stageOf,
  stageSelect,
} from '@/lib/applications/pipeline';
import { invitationLinkConfigurationError } from '@/lib/applications/link-config';
import { approveApplicant, requestScreening } from './actions';
import { DecisionForm, ScreeningSubmit } from './ReviewForms';
import { ApplicantList, BackToApplicants } from './ApplicantList';
import styles from './applications.module.css';
import { AddApplication } from '@/components/applications/ApplicationDialog';
import { ApplicationMenu } from '@/components/applications/ApplicationMenu';
import { AddReport } from '@/components/applications/AddReport';
import { Declined } from '@/components/applications/Declined';
import { PromoteApplicant } from '@/components/applications/PromoteApplicant';
import { InvitationList } from '@/components/applications/InvitationList';
import { unitName } from '@/lib/properties/format';

type SearchParams = {
  applicant?: string;
  notice?: string;
  q?: string;
  status?: string;
  propertyId?: string;
  unitId?: string;
  page?: string;
};
const statuses: ApplicationStatus[] = [
  'SUBMITTED',
  'SCREENING',
  'REVIEW',
  'APPROVED',
  'DECLINED',
  'WITHDRAWN',
];
const isDecided = (status: ApplicationStatus) => !OPEN.includes(status);
/** What was done to an application before the page was loaded. */
const NOTICES: Record<string, string> = {
  added: 'Application added.',
  saved: 'Application saved.',
  withdrawn: 'Application withdrawn.',
  reopened: 'Application reopened.',
  undone: 'Approval undone.',
  deleted: 'Application deleted.',
  approved: 'Applicant approved.',
  screening: 'Screening request sent.',
  report: 'Report saved.',
  removed: 'Report removed.',
  uninvited: 'Invitation withdrawn.',
};
/** About as many rows as stand beside one applicant. */
const LIST_SIZE = 7;
function initials(name: string) {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}
function formatDate(value: Date | null | undefined) {
  if (!value) return '—';
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(value);
}
function shortDate(value: Date) {
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(value);
}

export default async function ApplicationsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const [session, params] = await Promise.all([requireArea('LEASING'), searchParams]);
  const { zone } = session;
  /** The day something happened, for whoever reads of it. */
  const onDay = (moment: Date | null | undefined) => formatDate(moment && dateIn(zone, moment));
  const q = params.q?.trim().slice(0, 100) ?? '';
  const status = statuses.includes(params.status as ApplicationStatus)
    ? (params.status as ApplicationStatus)
    : undefined;
  const scope = scopeFilterFrom(params);
  const scopeWhere = unitScopeWhere(scope);
  const where = {
    organizationId: session.organizationId,
    ...scopeWhere,
    ...(status ? { status } : {}),
    ...(q
      ? {
          OR: [
            { applicantName: { contains: q, mode: 'insensitive' as const } },
            { applicantEmail: { contains: q, mode: 'insensitive' as const } },
            { unit: { number: { contains: q, mode: 'insensitive' as const } } },
            { unit: { property: { name: { contains: q, mode: 'insensitive' as const } } } },
          ],
        }
      : {}),
  };
  const include = {
    unit: { include: { property: true } },
    consents: { orderBy: { consentedAt: 'desc' as const } },
    reports: { orderBy: { createdAt: 'desc' as const } },
  };
  const filteredCount = await db.application.count({ where });
  const page = pageFrom(params.page, filteredCount, LIST_SIZE);
  const [applications, groups, totalCount, connections, pipelineRows, rules] = await Promise.all([
    db.application.findMany({
      where,
      include,
      orderBy: { appliedAt: 'desc' },
      skip: (page - 1) * LIST_SIZE,
      take: LIST_SIZE,
    }),
    db.application.groupBy({
      by: ['status'],
      where: { organizationId: session.organizationId, ...scopeWhere },
      _count: { _all: true },
    }),
    db.application.count({ where: { organizationId: session.organizationId, ...scopeWhere } }),
    db.providerConnection.findMany({
      where: { organizationId: session.organizationId, kind: 'SCREENING' },
      orderBy: { updatedAt: 'desc' },
    }),
    // Every undecided submitted application in scope, independent of search, filter and page.
    db.application.findMany({
      where: {
        organizationId: session.organizationId,
        ...scopeWhere,
        status: { in: OPEN },
      },
      select: stageSelect,
    }),
    rulesOf(session.organizationId),
  ]);
  const selected = params.applicant
    ? (applications.find((item) => item.id === params.applicant) ??
      (await db.application.findFirst({ where: { ...where, id: params.applicant }, include })))
    : (applications[0] ?? null);
  const ordered = applications;
  const scopeParams = new URLSearchParams({
    ...(scope.propertyId ? { propertyId: scope.propertyId } : {}),
    ...(scope.unitId ? { unitId: scope.unitId } : {}),
  });
  const clearHref = `/applications${scopeParams.size ? `?${scopeParams}` : ''}`;
  const countByStatus = new Map(
    groups.map(({ status: itemStatus, _count }) => [itemStatus, _count._all]),
  );
  const providers = connections.map((item) => item.provider);
  const providerStatus = screeningProviderStatus(connections, isSandboxEnabled());
  const linksUnavailable = invitationLinkConfigurationError();
  const counts = pipelineCounts(
    pipelineRows.filter((row) => OPEN.includes(row.status)).map((row) => stageOf(row, providers)),
  );

  const selectedConsent = selected
    ? currentScreeningConsent(selected.consents, providers)
    : undefined;
  const consent = hasCurrentConsent(selectedConsent);
  const report = selected?.reports[0];
  const { credit, background, evictions } = reportFacts(report?.summary);
  const incomeCents = selected?.monthlyIncome ? toCents(selected.monthlyIncome) : null;
  const askCents = toCents(selected?.unit.listedRent ?? selected?.unit.marketRent ?? 0);
  const short = shortOf({ incomeCents, credit, background, evictions }, askCents, rules);
  const canDecide = Boolean(
    selected && consent && selected.status === 'REVIEW' && report?.status === 'complete',
  );
  const selectedDecided = Boolean(selected && isDecided(selected.status));
  // Whoever agreed to a report from outside the app has agreed to no provider.
  const screens = !selectedDecided && selectedConsent?.provider !== OUTSIDE;
  const canScreen = Boolean(selected && canOrderReport(selected, connections));
  // Why Run screening is unavailable; missing consent is explained by the FCRA line.
  const screeningBlockedBy = canScreen
    ? undefined
    : consent || !selected?.applicantEmail
      ? 'screening-help'
      : 'consent-status';
  // What somebody who was declined was told.
  const letter = selected?.status === 'DECLINED' ? letterOf(selected.declineLetter) : null;
  const letterMail = selected && letter && (await letterTo(session.organizationId, selected));
  const sender = letter && (await loadCompany(session.organizationId));
  const selectedStage = selected ? stageOf(selected, providers) : null;
  const selectedSteps = selectedStage
    ? reviewSteps(selectedStage, Boolean(selected?.promotedTenantId))
    : null;
  const listHref = (next: { status?: ApplicationStatus }) => {
    const query = new URLSearchParams();
    if (q) query.set('q', q);
    if (next.status) query.set('status', next.status);
    if (scope.propertyId) query.set('propertyId', scope.propertyId);
    if (scope.unitId) query.set('unitId', scope.unitId);
    return `/applications${query.size ? `?${query}` : ''}`;
  };
  const statusTabs = [
    { label: 'All', href: listHref({}), active: !status, count: totalCount },
    {
      label: 'Ready',
      href: listHref({ status: 'REVIEW' }),
      active: status === 'REVIEW',
      count: countByStatus.get('REVIEW') ?? 0,
    },
    {
      label: 'Screening',
      href: listHref({ status: 'SCREENING' }),
      active: status === 'SCREENING',
      count: countByStatus.get('SCREENING') ?? 0,
    },
    {
      label: 'Consent',
      href: listHref({ status: 'SUBMITTED' }),
      active: status === 'SUBMITTED',
      count: countByStatus.get('SUBMITTED') ?? 0,
    },
  ];
  return (
    <section className={styles.applications} aria-label="Applications and screening">
      <ScopeLine organizationId={session.organizationId} filter={scope} tab="applications" />
      <PageHeader
        actions={[
          { label: 'Screening provider', href: '/integrations#screening-providers' },
          { label: 'Add application', href: '#add-application' },
          {
            label: 'Invite',
            href: `/applications/send${scopeParams.size ? `?${scopeParams}` : ''}`,
            primary: true,
            icon: 'plus',
          },
        ]}
      />
      <AddApplication scope={scope} />
      {params.notice && Object.hasOwn(NOTICES, params.notice) && (
        <NoticeToast message={NOTICES[params.notice]} />
      )}

      <SummaryBand
        eyebrow="Submitted applications"
        label="Applications at a glance"
        value={`${counts.toReview} to review`}
        detail={pipelineDetail(counts)}
      />

      <div className={styles.reviewGrid}>
        <ApplicantList count={filteredCount} total={totalCount}>
          <form
            className={styles.filters}
            action="/applications"
            method="get"
            role="search"
            aria-label="Filter applications"
          >
            <div className={`${styles.filterField} ${styles.search}`}>
              <SearchField
                maxLength={100}
                aria-label="Search applicants or units"
                name="q"
                placeholder="Search applicants"
                defaultValue={q}
              />
            </div>
            <label className={`field ${styles.filterField}`}>
              <AutoSubmitSelect
                aria-label="Filter by status"
                name="status"
                defaultValue={status ?? ''}
              >
                <option value="">All statuses</option>
                {statuses.map((item) => (
                  <option key={item} value={item}>
                    {item === 'REVIEW' ? 'Ready for decision' : labels[item]}
                  </option>
                ))}
              </AutoSubmitSelect>
            </label>
            {scope.propertyId && <input type="hidden" name="propertyId" value={scope.propertyId} />}
            {scope.unitId && <input type="hidden" name="unitId" value={scope.unitId} />}
            {(q || status) && (
              <Link href={clearHref} className="btn btn-ghost btn-sm">
                Clear filters
              </Link>
            )}
          </form>
          <div className={styles.phoneTabs}>
            <Tabs items={statusTabs} label="Application status" />
          </div>
          {ordered.length ? (
            <ul className={styles.applicantRows}>
              {ordered.map((application) => {
                const stage = stageOf(application, providers);
                const hasConsent = stage !== 'awaiting-consent';
                const checks = reportFacts(application.reports[0]?.summary);
                const needsReview = checks.background === 'review' || checks.evictions === 'review';
                const paramsForApplicant = new URLSearchParams();
                if (q) paramsForApplicant.set('q', q);
                if (status) paramsForApplicant.set('status', status);
                if (scope.propertyId) paramsForApplicant.set('propertyId', scope.propertyId);
                if (scope.unitId) paramsForApplicant.set('unitId', scope.unitId);
                paramsForApplicant.set('applicant', application.id);
                if (page > 1) paramsForApplicant.set('page', String(page));
                // A decision stands on its own; consent only matters while screening is still open.
                const decided = isDecided(application.status);
                const active = application.id === selected?.id;
                return (
                  <li key={application.id}>
                    <Link
                      className={active ? styles.applicantActive : styles.applicant}
                      href={
                        '/applications?' + paramsForApplicant.toString() + '#selected-applicant'
                      }
                      aria-current={active ? 'true' : undefined}
                    >
                      <span className={styles.applicantTop}>
                        <strong>{application.applicantName}</strong>
                        <Badge
                          tone={
                            !hasConsent && !decided
                              ? 'neutral'
                              : applicationStatusTone(application.status)
                          }
                        >
                          {decided
                            ? labels[application.status]
                            : !hasConsent
                              ? 'Awaiting consent'
                              : application.status === 'SUBMITTED'
                                ? 'Ready to screen'
                                : application.status === 'REVIEW'
                                  ? needsReview
                                    ? 'Needs review'
                                    : 'Ready'
                                  : labels[application.status]}
                        </Badge>
                      </span>
                      <small>
                        <Dots
                          items={[
                            application.unit.property.name,
                            application.unit.isImplicit
                              ? 'Whole property'
                              : unitName(application.unit.number),
                            shortDate(dateIn(zone, application.appliedAt)),
                          ]}
                        />
                      </small>
                    </Link>
                  </li>
                );
              })}
            </ul>
          ) : (
            <EmptyState
              title="No applications in this view"
              action={q || status ? 'Clear filters' : 'View properties'}
              href={q || status ? clearHref : '/properties'}
            />
          )}
          <Pagination
            page={page}
            total={filteredCount}
            size={LIST_SIZE}
            noun=""
            href={(p) => {
              const next = new URLSearchParams();
              if (q) next.set('q', q);
              if (status) next.set('status', status);
              if (scope.propertyId) next.set('propertyId', scope.propertyId);
              if (scope.unitId) next.set('unitId', scope.unitId);
              next.set('page', String(p));
              return '/applications?' + next.toString();
            }}
          />
        </ApplicantList>

        {selected ? (
          <section
            className={`card ${styles.detail}`}
            id="selected-applicant"
            tabIndex={-1}
            aria-labelledby="selected-title"
          >
            <BackToApplicants />
            <div className={styles.identity}>
              <Avatar initials={initials(selected.applicantName)} size="lg" />
              <div>
                <div className={styles.name}>
                  <h2 id="selected-title">{selected.applicantName}</h2>
                  <div className={styles.state}>
                    <Badge tone={applicationStatusTone(selected.status)}>
                      {selected.status === 'SUBMITTED' && consent
                        ? 'Ready to screen'
                        : labels[selected.status]}
                    </Badge>
                    <ApplicationMenu
                      key={selected.id}
                      entry={{
                        id: selected.id,
                        name: selected.applicantName,
                        email: selected.applicantEmail,
                        phone: selected.phone,
                        incomeCents,
                        movesIn: selected.moveInDate && dateInput(selected.moveInDate),
                        appliedOn: dayIn(zone, selected.appliedAt),
                        home: { id: selected.unitId, name: homeName(selected.unit) },
                        note: selected.note,
                      }}
                      status={selected.status}
                      isTenant={Boolean(selected.promotedTenantId)}
                      told={Boolean(letterMail?.told)}
                      scope={scope}
                    />
                  </div>
                </div>
                <div className={styles.unitLine}>
                  <Dots
                    items={[
                      <Link key="home" href={'/properties/' + selected.unit.propertyId}>
                        {selected.unit.property.name}
                      </Link>,
                      <Link
                        key="unit"
                        href={
                          '/properties/' +
                          selected.unit.propertyId +
                          '?unit=' +
                          encodeURIComponent(selected.unit.id)
                        }
                      >
                        {selected.unit.isImplicit
                          ? 'Whole property'
                          : unitName(selected.unit.number)}
                      </Link>,
                      `Applied ${onDay(selected.appliedAt)}`,
                      selected.moveInDate && `Moving in ${formatDate(selected.moveInDate)}`,
                      selected.applicantEmail && (
                        <EmailLink key="email" address={selected.applicantEmail} />
                      ),
                      selected.phone && (
                        <a key="phone" href={`tel:${selected.phone.replace(/[^\d+]/g, '')}`}>
                          {selected.phone}
                        </a>
                      ),
                    ]}
                  />
                </div>
              </div>
            </div>
            {selected.note && <p className={styles.note}>{selected.note}</p>}
            {selectedSteps && <Steps steps={selectedSteps.steps} current={selectedSteps.current} />}
            <div className={styles.provider}>
              <div className={styles.providerText}>
                <strong>
                  <Dots items={providerStatus.label} />
                </strong>
                <small>
                  <Dots
                    items={
                      report
                        ? `Report ${report.status} · ${providerName(report.provider)} · ${onDay(report.completedAt ?? report.createdAt)}`
                        : 'No screening report yet'
                    }
                  />
                </small>
                {screens && screeningBlockedBy === 'screening-help' && (
                  <small id="screening-help">
                    {selected.applicantEmail ? 'No provider is connected.' : 'No email address.'}
                  </small>
                )}
              </div>
              {!selectedDecided && (
                <div className={styles.order}>
                  <AddReport
                    key={selected.id}
                    application={selected.id}
                    facts={{
                      name: selected.applicantName,
                      incomeCents,
                      credit,
                      background,
                      evictions,
                    }}
                    made={
                      report?.provider === OUTSIDE
                        ? dayIn(zone, report.completedAt ?? report.createdAt)
                        : null
                    }
                    asks={!consent}
                    scope={scope}
                  />
                  {screens && (
                    <form action={requestScreening}>
                      <input type="hidden" name="applicationId" value={selected.id} />
                      {scope.propertyId && (
                        <input type="hidden" name="propertyId" value={scope.propertyId} />
                      )}
                      {scope.unitId && <input type="hidden" name="unitId" value={scope.unitId} />}
                      <ScreeningSubmit
                        disabled={!canScreen}
                        again={Boolean(report)}
                        describedBy={screeningBlockedBy}
                      />
                    </form>
                  )}
                </div>
              )}
            </div>
            <div className={styles.reportGrid} aria-label="Screening report">
              <div className="summary-stat" data-short={short.income || undefined}>
                <span className="summary-stat-label">Monthly income</span>
                <strong>{incomeCents === null ? '—' : usd(incomeCents)}</strong>
                <small>
                  {incomeCents === null
                    ? 'Not given'
                    : askCents
                      ? incomeTimes(incomeCents, askCents)
                      : 'No rent set'}
                </small>
              </div>
              <div className="summary-stat" data-short={short.credit || undefined}>
                <span className="summary-stat-label">Credit score</span>
                <strong>{credit ?? '—'}</strong>
                <small>
                  {credit === null
                    ? 'Not available'
                    : rules.credit
                      ? short.credit
                        ? `Below ${rules.credit}`
                        : `${rules.credit} or more`
                      : credit >= 700
                        ? 'Good'
                        : 'Review'}
                </small>
              </div>
              <div className="summary-stat" data-short={short.background || undefined}>
                <span className="summary-stat-label">Background check</span>
                <strong>{background ? (background === 'clear' ? 'Clear' : 'Review') : '—'}</strong>
                <small>
                  {background
                    ? background === 'clear'
                      ? 'No records found'
                      : 'Follow up required'
                    : 'Not available'}
                </small>
              </div>
              <div className="summary-stat" data-short={short.evictions || undefined}>
                <span className="summary-stat-label">Eviction check</span>
                <strong>{evictions ? (evictions === 'clear' ? 'Clear' : 'Review') : '—'}</strong>
                <small>
                  {evictions
                    ? evictions === 'clear'
                      ? 'No filings found'
                      : 'Follow up required'
                    : 'Not available'}
                </small>
              </div>
            </div>
            <div className={styles.compliance}>
              <p id="consent-status" className={styles.consent}>
                <Badge tone={consent ? 'success' : 'warning'}>
                  {consent ? 'FCRA consent recorded' : 'FCRA consent required'}
                </Badge>
                <span>
                  {consent
                    ? `${onDay(selectedConsent?.consentedAt)} · ${selectedConsent?.consentVersion}`
                    : 'Screening is blocked until the applicant authorizes it.'}
                </span>
              </p>
              <p>
                <strong>Fair housing:</strong> use the same written criteria for every applicant;
                never consider protected characteristics.
              </p>
            </div>
            <hr className={styles.divider} />
            <div className={styles.decisionSection}>
              {selected.status === 'APPROVED' ? (
                <>
                  <h3>Decision</h3>
                  <PromoteApplicant
                    key={selected.id}
                    applicationId={selected.id}
                    unitId={selected.unitId}
                    tenantId={selected.promotedTenantId}
                  />
                </>
              ) : selected.status === 'DECLINED' ? (
                <div className={styles.decision}>
                  <div>
                    <h3>
                      {selected.decidedAt ? `Declined ${onDay(selected.decidedAt)}` : 'Declined'}
                    </h3>
                    <p className={styles.decisionHelp}>
                      {reasonText(selected.decisionReason, letter)}
                    </p>
                  </div>
                  {letter && sender && (
                    <Declined
                      key={selected.id}
                      applicationId={selected.id}
                      email={selected.applicantEmail}
                      letter={letter}
                      sender={sender}
                      mail={letterMail?.mail ?? null}
                    />
                  )}
                </div>
              ) : selected.status === 'WITHDRAWN' ? (
                <h3>
                  {selected.decidedAt ? `Withdrawn ${onDay(selected.decidedAt)}` : 'Withdrawn'}
                </h3>
              ) : (
                <DecisionForm
                  key={selected.id}
                  approve={approveApplicant}
                  applicationId={selected.id}
                  propertyId={scope.propertyId}
                  unitId={scope.unitId}
                  ready={canDecide}
                  after={applicationsRedirectUrl(selected.id, '', scope)}
                />
              )}
            </div>
          </section>
        ) : (
          <section className={`card ${styles.detail}`}>
            <h2>
              {params.applicant
                ? 'Applicant unavailable in this view'
                : 'Select an applicant to review'}
            </h2>
            {(q || status || params.applicant) && (
              <Link href={clearHref} className="btn btn-secondary btn-sm">
                Reset review
              </Link>
            )}
          </section>
        )}
      </div>

      {await InvitationList({
        showSend: false,
        organizationId: session.organizationId,
        zone,
        scope,
        linksUnavailable,
      })}
    </section>
  );
}
