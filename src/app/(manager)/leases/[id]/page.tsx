import type { LeaseEventKind } from '@prisma/client';
import { notFound } from 'next/navigation';
import { DeleteDraftButton } from '@/components/lease-create/DeleteDraftButton';
import { FileLinks } from '@/components/lease-signing/FileLinks';
import signingStyles from '@/components/lease-signing/signing.module.css';
import look from '@/components/look/look.module.css';
import { NotesCard } from '@/components/notes/Notes';
import { ChooseOwner } from '@/components/owners/ChooseOwner';
import { AddCharge } from '@/components/payments/ChargeDialog';
import { LeaseSettings } from '@/components/payments/LeaseSettings';
import { MonthlyCharges } from '@/components/payments/MonthlyCharges';
import { RentLedger, RentLedgerRows } from '@/components/payments/RentLedger';
import {
  nextCharges,
  recentLedgerRows,
  toLastPayment,
  toLedgerRows,
  toPaymentViews,
} from '@/components/payments/ledger-view';
import { RecordPayment } from '@/components/payments/RecordPayment';
import { LeaseRulesCard } from '@/components/rules/LeaseRulesCard';
import { Icon, type IconKey } from '@/components/shell/Icons';
import { PageHeader } from '@/components/shell/PageHeader';
import { Alert, Badge, Dots, cx } from '@/components/ui';
import { workspaceTabHref } from '@/components/workspace/routes';
import { requireArea } from '@/lib/auth/access';
import { may, runsAll } from '@/lib/auth/areas';
import { AT_NAME, conditionPath, progressText } from '@/lib/condition/core';
import { conditionOf } from '@/lib/condition/load';
import { depositPath, isoDay } from '@/lib/deposits/core';
import { depositOf } from '@/lib/deposits/load';
import { signerMails } from '@/lib/esign/notify';
import { SIGNED_LEASE_NAME } from '@/lib/esign/service';
import { signedTerms } from '@/lib/esign/when-signed';
import { loadLeaseDraft } from '@/lib/lease-create/drafts';
import { comingDay, fullDay, usd } from '@/lib/homes/look';
import { homeName } from '@/lib/homes/plan';
import { moveInCharges } from '@/lib/lease-create/lease-summary';
import { ensureRentCharges, leaseLedger, periodLabel, takesPayment } from '@/lib/ledger';
import { isRemovable, leavingWith } from '@/lib/leases/bring-in';
import { dateInput } from '@/lib/leases/core';
import { leavingDates } from '@/lib/leases/close';
import { goesOn, neverStarted, nextStart, spanOf } from '@/lib/leases/current';
import { loadEnding } from '@/lib/leases/ended';
import { loadLeaseSettings } from '@/lib/leases/load-settings';
import { extraViews, listed, partText, whenText, wholeRent } from '@/lib/ledger/extras';
import { leaseName, payableLeases } from '@/lib/ledger/received';
import { formatMoney } from '@/lib/ledger/statement';
import { changeText, comingRent, daysToChoose, rentToday } from '@/lib/ledger/steps';
import { rentSchedule, toLedgerCharge } from '@/lib/ledger/store';
import { eventText } from '@/lib/leases/events';
import { listedTerm, money, term } from '@/lib/leases/format';
import { earlierStarts, rentStarts } from '@/lib/leases/monthly';
import { loadPeople } from '@/lib/leases/people';
import { leasesDb } from '@/lib/leases/queries';
import { canReopen } from '@/lib/leases/reopen';
import { termValues } from '@/lib/leases/term-fields';
import { sessionChannel } from '@/lib/mail/channel';
import { notesAbout } from '@/lib/notes/store';
import { propertiesDb } from '@/lib/properties/data';
import { addressLine, formatDate, unitName, wholeDays } from '@/lib/properties/format';
import { dateIn, todayIn } from '@/lib/reader-day';
import { loadLeaseRules } from '@/lib/rules/load';
import { fileEntry, goesOut } from '@/lib/storage/acts';
import { listedFor } from '@/lib/storage/lists';
import { ChangeHome } from '../ChangeHome';
import { EditLastDay, ReopenLease } from '../Ended';
import { FormDisclosure, LeaseStatusActions, NoticeForm } from '../LeaseForms';
import { EditTerms, RemoveRentChange } from '../Terms';
import { AgreementTab, CardHead, SignaturesCard } from './AgreementTab';
import { EditLeaseButton } from './EditLeaseButton';
import { LeaseDocumentGrid } from './LeaseDocumentGrid';
import { LeasePeople } from './LeasePeople';
import { LeaseSectionNavigation } from './LeaseSectionNavigation';
import { RemoveLeaseButton } from './RemoveLeaseButton';
import { RentStartButton, UnchargedRent } from './RentStart';
import { latestSentCopy, leasePaper, leaseWriting, paperSigners } from './agreement';
import { leaseResult, leaseResultMessages } from './feedback';
import styles from './lease-detail.module.css';
import {
  countedFrom,
  formatFileSize,
  lateLine,
  leasePeople,
  leaseStatusBadge,
  ordinal,
  signatureBanner,
  signatureSummary,
  termProgress,
} from './lease-view';

const LEASE_TABS = [
  { key: 'overview', label: 'Overview' },
  { key: 'agreement', label: 'Agreement' },
  { key: 'documents', label: 'Documents', short: 'Docs' },
  { key: 'payments', label: 'Payments' },
  { key: 'activity', label: 'Activity' },
] as const;

const EVENT_ICONS: Record<LeaseEventKind, IconKey> = {
  CREATED: 'plus',
  SENT: 'mail',
  SIGNED: 'pen',
  DECLINED: 'close',
  COMPLETED: 'check',
  RENEWED: 'redo',
  NOTICE_GIVEN: 'bell',
  NOTE: 'form',
};

/** Whole cents from a stored decimal; missing or invalid values count as zero. */
const toCents = (value: { toString(): string } | null | undefined) =>
  Math.round((Number(value?.toString() ?? 0) || 0) * 100);

/** A quiet text link with a trailing arrow, e.g. "View rent ledger →". */
function GoLink({ href, children, label }: { href: string; children: string; label?: string }) {
  return (
    <a className="section-link" href={href} aria-label={label}>
      {children} <span aria-hidden="true">→</span>
    </a>
  );
}

export default async function LeaseDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{
    propertyId?: string;
    unitId?: string;
    tab?: string;
    saved?: string;
    record?: string;
  }>;
}) {
  const session = await requireArea('LEASING');
  const [{ id }, query] = await Promise.all([params, searchParams]);
  // Whoever only finds the tenants sees what a lease says, and not what is paid on it.
  const books = may(session, 'MONEY');
  // The property Payments tab runs the same catch-up, so both read identical stored rent charges.
  const recording = books && query.record !== undefined;
  if (books && (!query.tab || query.tab === 'overview' || query.tab === 'payments' || recording))
    await ensureRentCharges(session.organizationId, new Date());
  const lease = await leasesDb(session.organizationId).detail(id, listedFor(session));
  if (!lease) notFound();
  const now = new Date();
  const { zone } = session;
  const today = todayIn(zone, now);
  /** The day something happened, for whoever reads of it. */
  const onDay = (moment: Date) => formatDate(dateIn(zone, moment));
  const property = lease.unit.property;
  const title = property.name + (lease.unit.isImplicit ? '' : ` · ${unitName(lease.unit.number)}`);
  const { organizationId } = session;
  const [sent, writing, draft, next] = await Promise.all([
    latestSentCopy(organizationId, lease.id),
    leaseWriting(lease),
    // Rent, move-in money and wording of a draft are its own until it starts.
    lease.status === 'DRAFT'
      ? loadLeaseDraft(organizationId, lease.id).then((open) => open?.draft ?? null)
      : null,
    lease.status === 'ACTIVE' ? leasesDb(organizationId).next(lease) : null,
  ]);
  // The same statement the property and unit Payments tabs show for this lease.
  const ledger = leaseLedger(lease, now);
  const lastPayment = toLastPayment(ledger.lastPayment);
  const ledgerRows = toLedgerRows(ledger.rows);
  const schedule = rentSchedule(lease);
  const { rentCents, dueDay: due } = rentToday(schedule, now);
  const rent = money(rentCents / 100);
  /** Another rent or due day from a later month on. */
  const planned = comingRent(schedule, now).map((change) => ({
    day: dateInput(change.from),
    what: changeText(change),
    says: `From ${formatDate(change.from)}: ${changeText(change)}`,
  }));
  const activities: { date: Date; text: string; icon: IconKey; by?: string | null }[] = [
    ...lease.documents.map((d) => ({
      date: d.createdAt,
      text: `${d.name} uploaded`,
      icon: 'file' as const,
    })),
    ...lease.events
      .filter(({ area }) => !area || may(session, area))
      .map((e) => ({
        date: e.createdAt,
        text: eventText(e),
        by: e.kind === 'NOTE' ? e.actorName : null,
        icon: EVENT_ICONS[e.kind],
      })),
    // A lease from before its steps were kept has at most notes.
    ...(lease.events.some(({ kind }) => kind !== 'NOTE')
      ? []
      : [
          ...(lease.signedAt
            ? [
                {
                  date: lease.signedAt,
                  text: 'Lease marked fully signed',
                  icon: EVENT_ICONS.COMPLETED,
                },
              ]
            : []),
          { date: lease.createdAt, text: 'Lease created', icon: EVENT_ICONS.CREATED },
        ]),
  ].sort(
    (a, b) =>
      dateIn(zone, b.date).getTime() - dateIn(zone, a.date).getTime() ||
      b.date.getTime() - a.date.getTime(),
  );
  const noticeGiven = lease.noticeGivenAt != null;
  const over = lease.status === 'ENDED' || lease.status === 'TERMINATED';
  // The server re-checks every rule (and locks) on delete; this only decides whether to offer it.
  const deletable =
    lease.status === 'DRAFT' &&
    lease.eSignStatus === 'NOT_SENT' &&
    !lease.signedAt &&
    !sent &&
    !lease.charges.length &&
    !lease.payments.length;

  const tabs = LEASE_TABS.filter((tab) => tab.key !== 'payments' || books);
  const activeTab = tabs.find((tab) => tab.key === query.tab)?.key ?? 'overview';
  const [condition, deposit] =
    activeTab === 'overview' && lease.status !== 'DRAFT'
      ? await Promise.all([
          conditionOf({ organizationId, side: 'LANDLORD', id: session.subjectId, zone }, lease.id),
          books ? depositOf(organizationId, lease.id, { now, zone }) : null,
        ])
      : [[], null];
  // Derive scope from the authorized lease, never from caller-supplied IDs.
  const scoped = Boolean(query.propertyId || query.unitId);
  const returnScope = query.unitId ? 'unit' : scoped ? 'property' : undefined;
  const saved = leaseResult(query.saved);
  const backHref = scoped
    ? workspaceTabHref(property.id, 'leases', query.unitId ? lease.unitId : undefined)
    : '/leases';
  const paymentsHref = workspaceTabHref(property.id, 'payments', lease.unitId);
  const ledgerHref = `/leases/${lease.id}/ledger`;
  const tabHref = (tab: string) => {
    const search = new URLSearchParams();
    if (scoped) search.set('propertyId', property.id);
    if (query.unitId) search.set('unitId', lease.unitId);
    if (tab !== 'overview') search.set('tab', tab);
    return `/leases/${lease.id}${search.size ? `?${search}` : ''}`;
  };
  const recordHref = `${tabHref(activeTab)}${tabHref(activeTab).includes('?') ? '&' : '?'}record=1`;
  const recordable = recording
    ? await payableLeases(organizationId, { id: lease.id }, { now, settled: true })
    : [];
  const leaseFile = lease.documents.find((d) => d.kind === 'LEASE');
  const channel =
    activeTab === 'overview' || activeTab === 'agreement' ? await sessionChannel(session) : null;
  const emails = Boolean(channel && channel.mode !== 'off');
  const [mails, rules] =
    activeTab === 'agreement'
      ? await Promise.all([
          sent && !sent.signedAt ? signerMails(organizationId, sent) : undefined,
          loadLeaseRules(organizationId, lease.id, { now, email: emails }),
        ])
      : [undefined, null];
  const renters =
    activeTab === 'overview' && lease.status === 'ACTIVE'
      ? await loadPeople(organizationId, lease.id, { now, money: books })
      : null;
  const signature = signatureSummary({
    eSignStatus: lease.eSignStatus,
    signedAt: lease.signedAt,
    agreement: sent,
    leaseFileId: leaseFile?.id ?? null,
    over,
    viewerId: session.subjectId,
    mails,
  });
  // Shown only while its one action leads elsewhere.
  const signing = signatureBanner(signature, lease, onDay);
  const banner = signing && signing.action.tab !== activeTab ? signing : null;
  const paper = activeTab === 'agreement' ? leasePaper(lease, sent, writing, draft) : null;
  const reopenable =
    activeTab === 'agreement' &&
    lease.status === 'ACTIVE' &&
    writing.written &&
    (await canReopen(organizationId, lease.id));
  const settings = activeTab === 'payments' ? await loadLeaseSettings(lease, now) : null;
  const removable =
    activeTab === 'agreement' &&
    lease.eSignStatus === 'SIGNED_ELSEWHERE' &&
    (await isRemovable(organizationId, lease.id));
  const leaving = removable ? await leavingWith(organizationId, lease.id) : [];
  // Whoever takes the lease away is told of them.
  const notes =
    activeTab === 'overview' || (activeTab === 'agreement' && (deletable || removable))
      ? await notesAbout(organizationId, { leaseId: lease.id }, { zone })
      : [];
  const ending =
    activeTab === 'agreement' && over
      ? await loadEnding(organizationId, lease.id, { now, money: books })
      : null;
  const owners =
    activeTab === 'agreement' && lease.status === 'ACTIVE' && !property.ownerId && runsAll(session)
      ? await propertiesDb(organizationId).listOwners()
      : null;
  const counted = countedFrom(now, zone, next);
  const status = leaseStatusBadge(lease, now, next, counted);
  const progress = termProgress(lease, counted, formatDate, nextStart(lease));
  const dueDay = ordinal(due);
  const active = lease.status === 'ACTIVE';
  // Nobody moves out of a lease that was called off.
  const moveOut = neverStarted(lease) ? null : lease.moveOutDate;
  const moveOutText = moveOut
    ? formatDate(moveOut)
    : active || lease.status === 'DRAFT'
      ? 'Not scheduled'
      : '—';
  // An older lease doesn't say when they left, so it was at its end.
  const left = moveOut ?? (ending?.days && lease.endDate);
  const lateFee = toCents(lease.lateFee)
    ? `${money(lease.lateFee)} after ${lease.graceDays} ${lease.graceDays === 1 ? 'day' : 'days'}`
    : 'None';
  const termLine = wholeDays(listedTerm(lease, counted, nextStart(lease)));
  const { monthly } = spanOf(lease, counted, nextStart(lease));
  // A term that goes on from month to month says so beside its dates.
  const termFact =
    lease.term === 'FIXED_THEN_MONTHLY' && (active || lease.status === 'DRAFT') ? (
      <>
        {wholeDays(term(lease.startDate, lease.endDate))}
        <small>{monthly ? termLine : 'Then month to month'}</small>
      </>
    ) : (
      termLine
    );
  // Primary tenant first: the header names them, the Tenants card marks them.
  const people = [...lease.tenants].sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary));
  const names = people.map(({ tenant }) => tenant.name);
  const tenantLine = !names.length
    ? 'No tenants yet'
    : names.length <= 2
      ? names.join(', ')
      : `${names[0]} +${names.length - 1}`;
  const ledgerScope = [periodLabel(lease, ledger.rows), active ? '' : status.label]
    .filter(Boolean)
    .join(' · ');
  // Late rows open this lease's reminder review; a reminder is never sent from the ledger.
  // A plain object: this server page cannot hand functions to the client ledger rows.
  const reminderHrefs = { [lease.id]: `${ledgerHref}#reminder-review` };
  const late = lateLine(ledgerRows, lease.graceDays);
  // The rent nobody is charged for: after an end date where it stopped, or in between.
  const charges = lease.charges.map(toLedgerCharge);
  const starts = rentStarts(schedule, charges, now);
  const earlier = earlierStarts(lease, charges, now);
  const uncharged = goesOn(lease) && starts.length > 0;
  const ledgerNotes = (
    <>
      {late && <p className={styles.lateLine}>{late}</p>}
      {uncharged && <UnchargedRent leaseId={lease.id} placeLabel={title} starts={starts} />}
    </>
  );
  const signedDocument = lease.documents.find((d) => d.id === signature.signedFileId);
  const signedFile = signature.signedFileId
    ? {
        id: signature.signedFileId,
        name: signedDocument?.name ?? SIGNED_LEASE_NAME,
        mimeType: signedDocument?.mimeType ?? 'application/pdf',
      }
    : null;
  const addendums = lease.documents.filter(goesOut);
  const papers = [
    ...(signedFile ? [signedFile] : []),
    ...lease.documents.filter(({ id, kind }) => kind === 'LEASE' && id !== signedFile?.id),
    ...addendums,
  ];
  // Page by page, as they were added.
  const uploaded = lease.documents.filter(({ kind }) => kind === 'LEASE').toReversed();
  const byHand = signature.kind === 'ELSEWHERE' || signature.kind === 'RECORDED';

  /** What is charged with the rent, or taken off it, and what a month comes to with that. */
  const extras = extraViews(schedule, charges, now);
  const listedExtras = listed(extras);
  const { cents: wholeCents } = wholeRent(schedule, now);
  // Changed since, with the signatures under it kept: what they signed stands beside it.
  const signed =
    sent?.signedAt && !sent.supersededAt && lease.eSignStatus === 'SIGNED'
      ? signedTerms(sent.snapshot, lease, { rentCents, dueDay: due, extras }, now)
      : {};
  const choices = active ? daysToChoose(schedule, charges, now) : null;
  const depositCents = toCents(lease.deposit);
  const petCents = toCents(lease.petDeposit);
  const depositDetail = petCents ? `+ ${money(lease.petDeposit)} pet deposit` : undefined;
  const upcoming = nextCharges(ledgerRows);
  const [first] = upcoming;
  // A draft has no ledger yet: show what starting it will charge.
  const moveIn = draft && moveInCharges(draft, now);
  const nextRent = moveIn?.recurring[0];
  const [change] = planned;
  const figures: { label: string; value: string; detail?: string; late?: boolean }[] = [
    {
      label: 'Monthly rent',
      value: usd(rentCents),
      detail: [
        `Due on the ${dueDay}`,
        wholeCents !== rentCents && `${usd(wholeCents)} in total`,
        change && `${change.what} from ${comingDay(change.day, today)}`,
      ]
        .filter(Boolean)
        .join(' · '),
    },
    { label: 'Deposit', value: usd(depositCents), detail: depositDetail },
    ...(draft
      ? [
          {
            label: draft.heldDeposit ? 'Due at start' : 'Due at move-in',
            value: moveIn ? usd(moveIn.totalCents) : '—',
            detail: moveIn?.rows.length ? `On ${formatDate(lease.startDate)}` : undefined,
          },
          {
            label: 'Next rent',
            value: nextRent ? usd(nextRent.amountCents) : '—',
            detail: nextRent ? `Due ${formatDate(nextRent.date)}` : undefined,
          },
        ]
      : !books
        ? []
        : [
            {
              label: ledger.balanceCents < 0 ? 'Credit' : 'Balance due',
              value: usd(Math.abs(ledger.balanceCents)),
              detail: late
                ? 'Past due'
                : lastPayment
                  ? `Last paid ${lastPayment.dateLabel}`
                  : 'No payments yet',
              late: Boolean(late),
            },
            {
              label: 'Next charge',
              value: first ? usd(upcoming.reduce((sum, row) => sum + row.amountCents, 0)) : '—',
              // Several are named in the list below.
              detail: first
                ? `${first.type === 'Rent' || upcoming.length > 1 ? '' : `${first.description} · `}Due ${first.dateLabel}`
                : 'Nothing scheduled',
            },
          ]),
  ];
  const activityList = (items: typeof activities) => (
    <ol className={styles.timeline}>
      {items.map((item, index) => (
        <li className={styles.event} key={index}>
          <span className={look.face} aria-hidden="true">
            <Icon name={item.icon} size={16} />
          </span>
          <span className={styles.eventText}>
            <strong>
              <Dots items={item.text} />
            </strong>
            <small>
              <Dots items={[onDay(item.date), item.by]} />
            </small>
          </span>
        </li>
      ))}
    </ol>
  );

  /** Below the unit. A draft has no charges yet, so there they stand under the empty list. */
  const isDraft = lease.status === 'DRAFT';
  const home = homeName(lease.unit);
  // A lease that is to renew another one goes where that one goes.
  const movable = isDraft ? !writing.renewId : !neverStarted(lease);
  const documents = (
    <section className={isDraft ? 'card' : undefined} aria-labelledby="lease-documents-card">
      <CardHead title="Documents" id="lease-documents-card">
        <GoLink href={tabHref('documents')}>All documents</GoLink>
      </CardHead>
      {papers.length ? (
        <ul className={signingStyles.files}>
          {papers.map(({ id, name, mimeType }) => (
            <li key={id}>
              <span>{name}</span>
              <FileLinks id={id} name={name} mimeType={mimeType} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">No lease or addendums on file.</p>
      )}
    </section>
  );
  /** Terms, tenants, unit and documents: one quiet column beside the overview's charges. */
  const detailsCard = (
    <aside className={cx('card', styles.details)} aria-label="Lease details">
      <section aria-labelledby="lease-terms-card">
        <CardHead title="Terms" id="lease-terms-card">
          <GoLink href={tabHref('agreement')}>View lease</GoLink>
        </CardHead>
        <dl className="kv">
          <div>
            <dt>Term</dt>
            <dd>{termFact}</dd>
          </div>
          <div>
            <dt>Late fee</dt>
            <dd>{lateFee}</dd>
          </div>
          {lease.occupants && (
            <div>
              <dt>Occupants</dt>
              <dd>{lease.occupants}</dd>
            </div>
          )}
          <div>
            <dt>Notice</dt>
            <dd>{noticeGiven ? formatDate(lease.noticeGivenAt!) : 'No notice given'}</dd>
          </div>
          <div>
            <dt>Move-out</dt>
            <dd>{moveOutText}</dd>
          </div>
        </dl>
      </section>
      <LeasePeople
        leaseId={lease.id}
        people={leasePeople(lease, formatDate)}
        view={renters}
        email={emails}
      />
      <section aria-labelledby="lease-unit">
        <CardHead title="Unit" id="lease-unit">
          {movable && <ChangeHome leaseId={lease.id} place={home} />}
        </CardHead>
        <div className={styles.unit}>
          <p>
            <a href={`/properties/${property.id}`}>{property.name}</a>
            {!lease.unit.isImplicit && (
              <>
                {' · '}
                <a href={`/properties/${property.id}/units/${lease.unitId}`}>
                  {unitName(lease.unit.number)}
                </a>
              </>
            )}
          </p>
          <p className="muted">{addressLine(property)}</p>
          {signed.home && <p className="muted">{signed.home}</p>}
        </div>
      </section>
      {condition.length > 0 && (
        <section aria-labelledby="lease-condition">
          <CardHead title="Condition" id="lease-condition" />
          <dl className="kv">
            {condition.map((line) => (
              <div key={line.at}>
                <dt>{AT_NAME[line.at]}</dt>
                <dd>
                  <a className={look.text} href={conditionPath('LANDLORD', line)}>
                    {progressText(line.progress, 'LANDLORD', 'tenant')}
                  </a>
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      {deposit && (
        <section aria-labelledby="lease-deposit">
          <CardHead title="Deposit" id="lease-deposit">
            <GoLink href={depositPath('LANDLORD', lease.id)}>Statement</GoLink>
          </CardHead>
          <dl className="kv">
            {deposit.sent ? (
              <>
                <div>
                  <dt>{deposit.short ? 'Still owed' : 'Returned'}</dt>
                  <dd>{formatMoney(deposit.short || deposit.cents)}</dd>
                </div>
                <div>
                  <dt>Sent</dt>
                  <dd>{fullDay(deposit.sent)}</dd>
                </div>
              </>
            ) : (
              <>
                <div>
                  <dt>Held</dt>
                  <dd>{deposit.recorded ? formatMoney(deposit.cents) : 'Not recorded'}</dd>
                </div>
                {deposit.due && (
                  <div>
                    <dt>Return by</dt>
                    <dd className={deposit.due < today ? styles.past : undefined}>
                      {fullDay(deposit.due)}
                    </dd>
                  </div>
                )}
              </>
            )}
          </dl>
        </section>
      )}
      {!isDraft && documents}
    </aside>
  );

  /** Rent, deposit and late fee beside the full ledger. */
  const paymentTermsCard = (
    <section className="card" aria-labelledby="lease-payment-terms">
      <CardHead title="Payment terms" id="lease-payment-terms" />
      <dl className={styles.terms}>
        <div>
          <dt>Rent</dt>
          <dd>
            <Dots items={[rent, `due on the ${dueDay}`]} />
            {planned.map(({ day, says }) => (
              <small key={day}>{says}</small>
            ))}
          </dd>
        </div>
        <div>
          <dt>Deposit</dt>
          <dd>{money(lease.deposit)}</dd>
        </div>
        <div>
          <dt>Late fee</dt>
          <dd>{lateFee}</dd>
        </div>
        <div>
          <dt>Term</dt>
          <dd>{termFact}</dd>
        </div>
      </dl>
    </section>
  );

  return (
    <>
      <PageHeader
        title={title}
        back={{ href: backHref, label: scoped ? `${property.name} leases` : 'Leases' }}
        meta={`${tenantLine} · ${termLine} · ${rent}/mo`}
        actions={[
          ...(books &&
          (takesPayment(lease.status, ledger.balanceCents) ||
            // Beside its ledger there is a way to put that right, also once it is settled.
            (activeTab === 'payments' && lease.status !== 'DRAFT'))
            ? [{ label: 'Record payment', href: recordHref }]
            : []),
          ...(active
            ? [
                next
                  ? { label: 'Next lease', href: `/leases/${next.id}`, primary: true }
                  : { label: 'Renew lease', href: `/leases/new?renew=${lease.id}`, primary: true },
              ]
            : []),
          ...(lease.status === 'DRAFT'
            ? [{ label: 'Continue', href: `/leases/new?draft=${lease.id}`, primary: true }]
            : []),
        ]}
      />

      {recordable.length > 0 && <RecordPayment key={now.getTime()} leases={recordable} />}

      <div className={styles.workspace}>
        <section className={styles.strip} aria-label="Lease summary">
          <span className={styles.pills}>
            <Badge tone={status.tone}>{status.label}</Badge>
            {lease.status !== 'DRAFT' && (
              <Badge tone={signature.badge.tone}>{signature.badge.label}</Badge>
            )}
            {noticeGiven && (
              <Badge tone="warning">Notice given {formatDate(lease.noticeGivenAt!)}</Badge>
            )}
          </span>
          <span className={styles.progress}>
            <span>
              <strong>{progress.label}</strong>
              {progress.detail && ` · ${progress.detail}`}
            </span>
            {progress.percent !== null && (
              <span
                className={styles.meter}
                role="meter"
                aria-label="Lease term elapsed"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={progress.percent}
                aria-valuetext={progress.label}
              >
                <span style={{ width: `${progress.percent}%` }} />
              </span>
            )}
          </span>
        </section>

        {/* Shown only when someone has to act; stored state only, no status checks run here. */}
        {banner && (
          <section className={styles.banner} aria-label="Agreement signing">
            {banner.mark && <i className={look.dot} data-mark={banner.mark} aria-hidden="true" />}
            <p className={styles.bannerText}>
              <strong>{banner.title}</strong>
              {banner.detail && <span>{banner.detail}</span>}
            </p>
            <a
              className="btn btn-secondary btn-sm"
              href={tabHref(banner.action.tab)}
              // The accessible name starts with the visible words and keeps the context.
              aria-label={banner.action.ariaLabel}
            >
              {banner.action.label}
            </a>
          </section>
        )}

        {starts.length > 0 && !uncharged && (
          <section className={styles.banner} aria-label="Rent after the end date">
            <i className={look.dot} data-mark="late" aria-hidden="true" />
            <p className={styles.bannerText}>
              <strong>No rent is charged after {formatDate(lease.endDate)}</strong>
            </p>
            <RentStartButton leaseId={lease.id} placeLabel={title} starts={starts} kind="keep" />
          </section>
        )}

        {/* Document links avoid the reproduced stalled client section transition. */}
        <LeaseSectionNavigation activeTab={activeTab} className={cx('tabs', styles.tabs)}>
          {tabs.map((tab) => (
            <a
              key={tab.key}
              href={tabHref(tab.key)}
              aria-current={activeTab === tab.key ? 'page' : undefined}
            >
              {'short' in tab ? (
                <>
                  <span className={styles.tabLong}>{tab.label}</span>
                  <span className={styles.tabShort} aria-hidden="true">
                    {tab.short}
                  </span>
                </>
              ) : (
                tab.label
              )}
            </a>
          ))}
        </LeaseSectionNavigation>
        <div className={styles.panel} id={`lease-${activeTab}`}>
          {activeTab === 'overview' && (
            <>
              <dl
                className={cx(styles.figures, figures.length === 2 && styles.pair)}
                aria-label="Lease figures"
              >
                {figures.map(({ label, value, detail, late }) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>
                      <b data-late={late ? '' : undefined}>{value}</b>
                      {detail && (
                        <span>
                          <Dots items={detail} />
                        </span>
                      )}
                    </dd>
                  </div>
                ))}
              </dl>
              <div className="split">
                <div className="col">
                  {books && (
                    <section className="card" aria-labelledby="lease-charges">
                      <CardHead title="Charges" id="lease-charges">
                        <GoLink href={tabHref('payments')}>View rent ledger</GoLink>
                      </CardHead>
                      {ledgerNotes}
                      <RentLedgerRows
                        groups={[
                          {
                            id: lease.id,
                            heading: `${title} · recent charges`,
                            meta: '',
                            balanceCents: ledger.balanceCents,
                            active,
                            rows: recentLedgerRows(ledgerRows),
                          },
                        ]}
                        groupHeadings={false}
                        compact
                        emptyText={
                          lease.status === 'DRAFT'
                            ? 'No charges until the lease starts.'
                            : active
                              ? undefined
                              : 'No charges.'
                        }
                        reminderHrefs={reminderHrefs}
                      />
                    </section>
                  )}
                  {isDraft && documents}
                  <NotesCard about={{ leaseId: lease.id }} notes={notes} />
                  <section className="card" aria-labelledby="lease-activity-card">
                    <CardHead title="Activity" id="lease-activity-card">
                      {activities.length > 5 && (
                        <GoLink
                          href={tabHref('activity')}
                          label={`All activity: ${activities.length} events`}
                        >
                          All activity
                        </GoLink>
                      )}
                    </CardHead>
                    {activityList(activities.slice(0, 5))}
                  </section>
                </div>
                {detailsCard}
              </div>
            </>
          )}
          {activeTab === 'agreement' && (
            <>
              {(saved === 'activated' || saved === 'terminated') && (
                <Alert tone="success">{leaseResultMessages[saved]}</Alert>
              )}
              <AgreementTab
                paper={paper}
                files={uploaded}
                signers={paperSigners(paper, signature, people)}
                documentsHref={tabHref('documents')}
              >
                {(!isDraft || paper) && (
                  <SignaturesCard
                    leaseId={lease.id}
                    open={active}
                    signature={signature}
                    written={Boolean(writing.raw)}
                    printable={Boolean(paper)}
                    email={mails && channel?.mode}
                    files={byHand ? uploaded : signedFile ? [signedFile] : []}
                    listed={Boolean(paper)}
                    archiveStatus={sent?.archiveStatus ?? null}
                    zone={zone}
                    ownerless={!property.ownerId}
                    chooseOwner={
                      owners && (
                        <ChooseOwner
                          property={{ id: property.id, name: property.name }}
                          owners={owners}
                          className="btn btn-primary btn-sm"
                        />
                      )
                    }
                  />
                )}
                <section className={cx('card', styles.card)} aria-labelledby="lease-terms-heading">
                  <CardHead title="Terms" id="lease-terms-heading">
                    {reopenable ? (
                      <EditLeaseButton
                        leaseId={lease.id}
                        sent={signature.kind === 'OPEN'}
                        signed={signature.signers.filter((s) => s.signedAt).map((s) => s.name)}
                      />
                    ) : (
                      choices && (
                        <EditTerms
                          leaseId={lease.id}
                          values={termValues({
                            ...lease,
                            monthlyRent: rentCents / 100,
                            rentDueDay: due,
                          })}
                          days={choices.days.map(dateInput)}
                          usual={choices.usual && dateInput(choices.usual)}
                          today={dateInput(now)}
                          signing={
                            lease.eSignStatus === 'SIGNED' && sent
                              ? 'signed'
                              : signature.kind === 'OPEN'
                                ? 'sent'
                                : null
                          }
                        />
                      )
                    )}
                  </CardHead>
                  <dl className="kv">
                    <div>
                      <dt>Term</dt>
                      <dd>
                        {termFact}
                        {signed.term && <small>{signed.term}</small>}
                      </dd>
                    </div>
                    <div>
                      <dt>Rent</dt>
                      <dd>
                        {rent} on the {dueDay}
                        {planned.map(({ day, says }) => (
                          <small key={day} className={styles.planned}>
                            {says}{' '}
                            {active && (
                              <RemoveRentChange leaseId={lease.id} day={day} says={says} />
                            )}
                          </small>
                        ))}
                        {signed.rent && <small>{signed.rent}</small>}
                      </dd>
                    </div>
                    {(listedExtras.length > 0 || signed.extras) && (
                      <div>
                        <dt>Monthly charges</dt>
                        <dd>
                          {listedExtras.map((extra) => (
                            <div key={extra.id}>
                              {partText(extra, usd)}
                              {whenText(extra) && <small>{whenText(extra)}</small>}
                            </div>
                          ))}
                          {!listedExtras.length && 'None'}
                          {signed.extras && <small>{signed.extras}</small>}
                        </dd>
                      </div>
                    )}
                    <div>
                      <dt>Deposit</dt>
                      <dd>
                        {money(lease.deposit)}
                        {depositDetail && ` ${depositDetail}`}
                        {signed.deposit && <small>{signed.deposit}</small>}
                      </dd>
                    </div>
                    <div>
                      <dt>Late fee</dt>
                      <dd>
                        {lateFee}
                        {signed.lateFee && <small>{signed.lateFee}</small>}
                      </dd>
                    </div>
                    {signed.home && (
                      <div>
                        <dt>Home</dt>
                        <dd>
                          {home}
                          <small>{signed.home}</small>
                        </dd>
                      </div>
                    )}
                    {signed.tenants && (
                      <div>
                        <dt>Tenants</dt>
                        <dd>
                          {names.join(', ')}
                          <small>{signed.tenants}</small>
                        </dd>
                      </div>
                    )}
                    {signed.occupants && (
                      <div>
                        <dt>Occupants</dt>
                        <dd>
                          {lease.occupants || 'None'}
                          <small>{signed.occupants}</small>
                        </dd>
                      </div>
                    )}
                    {writing.template && (
                      <div>
                        <dt>Template</dt>
                        <dd>
                          {writing.template.id ? (
                            <a href={`/leases/templates/${writing.template.id}`}>
                              {writing.template.name}
                            </a>
                          ) : (
                            writing.template.name
                          )}
                        </dd>
                      </div>
                    )}
                  </dl>
                </section>
                {rules && <LeaseRulesCard leaseId={lease.id} rules={rules} started={active} />}
                {(active || noticeGiven || left) && (
                  <section
                    className={cx('card', styles.card)}
                    id="lease-notice-card"
                    aria-labelledby="lease-notice-heading"
                  >
                    <CardHead title={over ? 'Move-out' : 'Notice'} id="lease-notice-heading">
                      {ending?.days && (
                        <EditLastDay leaseId={lease.id} days={ending.days} label="Last day" />
                      )}
                      {active && (
                        <FormDisclosure
                          label={noticeGiven ? 'Update notice' : 'Record notice'}
                          open={saved === 'notice'}
                        >
                          <NoticeForm
                            leaseId={lease.id}
                            noticeGivenAt={
                              lease.noticeGivenAt ? dateInput(lease.noticeGivenAt) : ''
                            }
                            moveOutDate={lease.moveOutDate ? dateInput(lease.moveOutDate) : ''}
                            returnScope={returnScope}
                            placeLabel={title}
                            saved={saved === 'notice'}
                          />
                        </FormDisclosure>
                      )}
                    </CardHead>
                    <dl className="kv">
                      {(active || noticeGiven) && (
                        <div>
                          <dt>{over ? 'Notice given' : 'Given'}</dt>
                          <dd>
                            {noticeGiven ? formatDate(lease.noticeGivenAt!) : 'No notice given'}
                          </dd>
                        </div>
                      )}
                      {(active || left) && (
                        <div>
                          <dt>{over ? 'Last day' : 'Move-out'}</dt>
                          <dd>{left ? formatDate(left) : moveOutText}</dd>
                        </div>
                      )}
                    </dl>
                  </section>
                )}
                {paper?.kind === 'draft' && addendums.length > 0 && (
                  <section className="card" aria-labelledby="lease-addendums">
                    <CardHead title="Addendums" id="lease-addendums" />
                    <ul className={signingStyles.files}>
                      {addendums.map(({ id, name, mimeType }) => (
                        <li key={id}>
                          <span>{name}</span>
                          <FileLinks id={id} name={name} mimeType={mimeType} />
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
                {(active || isDraft || removable || ending?.reopen) && (
                  <section className={styles.endings} aria-label="Lease actions">
                    {(active || (isDraft && (sent || !writing.written))) && (
                      <LeaseStatusActions
                        placeLabel={title}
                        leaseId={lease.id}
                        does={active ? 'terminate' : sent ? 'discard' : 'activate'}
                        left={active ? leavingDates(lease, now) : null}
                        returnScope={returnScope}
                      />
                    )}
                    {ending?.reopen && (
                      <ReopenLease leaseId={lease.id} placeLabel={title} reopen={ending.reopen} />
                    )}
                    {removable && (
                      <RemoveLeaseButton
                        leaseId={lease.id}
                        placeLabel={title}
                        tenants={people.length}
                        staying={people
                          .filter(({ tenant }) => !leaving.some(({ id }) => id === tenant.id))
                          .map(({ tenant }) => tenant.name)}
                        notes={notes.length}
                      />
                    )}
                    {deletable && (
                      <DeleteDraftButton
                        leaseId={lease.id}
                        placeLabel={title}
                        tenantName={names.join(', ') || undefined}
                        renewal={Boolean(writing.renewId)}
                        fileCount={lease.documents.length}
                        noteCount={notes.length}
                        returnTo={returnScope ?? 'leases'}
                      />
                    )}
                  </section>
                )}
              </AgreementTab>
            </>
          )}
          {activeTab === 'documents' && (
            <section className="card" id="documents" aria-labelledby="lease-files">
              <CardHead title="Lease documents" id="lease-files">
                <GoLink href="/documents">Portfolio documents</GoLink>
              </CardHead>
              <LeaseDocumentGrid
                leaseId={lease.id}
                documents={lease.documents.map((file) => ({
                  ...fileEntry(file)!,
                  uploaded: onDay(file.createdAt),
                  size: formatFileSize(Number(file.sizeBytes)) || undefined,
                  // An uploaded file is on record, not proof of signatures (as in Documents).
                  signed: file.id === signature.signedFileId && signature.kind === 'SIGNED',
                }))}
              />
            </section>
          )}
          {activeTab === 'payments' && (
            <>
              {paymentTermsCard}
              {active && extras.length > 0 && (
                <MonthlyCharges leaseId={lease.id} rentCents={rentCents} extras={extras} />
              )}
              {settings && <LeaseSettings {...settings} today={isoDay(now)} />}
              <RentLedger
                scope={ledgerScope}
                balanceCents={ledger.balanceCents}
                lastPayment={lastPayment}
                actions={
                  <>
                    <GoLink
                      href={paymentsHref}
                      label={`Payments: open ${lease.unit.isImplicit ? 'property' : 'unit'} Payments to send reminders`}
                    >
                      Payments
                    </GoLink>
                    {!isDraft && (
                      <AddCharge leases={[{ id: lease.id, label: leaseName(lease), active }]} />
                    )}
                  </>
                }
                notes={ledgerNotes}
                footer={
                  <>
                    <GoLink href={ledgerHref}>Full ledger &amp; reminder review</GoLink>
                    {earlier.length > 0 && (
                      <RentStartButton
                        leaseId={lease.id}
                        placeLabel={title}
                        starts={earlier}
                        kind="earlier"
                      />
                    )}
                  </>
                }
              >
                <RentLedgerRows
                  groups={[
                    {
                      id: lease.id,
                      heading: title,
                      meta: '',
                      balanceCents: ledger.balanceCents,
                      active,
                      rows: ledgerRows,
                      payments: toPaymentViews(ledger.payments),
                    },
                  ]}
                  groupHeadings={false}
                  reminderHrefs={reminderHrefs}
                />
              </RentLedger>
            </>
          )}
          {activeTab === 'activity' && (
            <section className="card" aria-labelledby="lease-activity-heading">
              <CardHead title="Activity" id="lease-activity-heading" />
              {activityList(activities)}
            </section>
          )}
        </div>
      </div>
    </>
  );
}
