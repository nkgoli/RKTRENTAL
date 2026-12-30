import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Fragment } from 'react';
import { FileMenu } from '@/components/files/FileMenu';
import { Latest } from '@/components/look/Latest';
import { statusTones } from '@/components/maintenance/editor-view';
import { AddNote, NoteMenu } from '@/components/notes/Notes';
import { loadReminderChannels } from '@/components/notifications/server';
import { StopAutopay } from '@/components/payments/LeaseSettings';
import { paymentPill, toPaymentView } from '@/components/payments/ledger-view';
import { PaymentMenu, RefundEdit } from '@/components/payments/PaymentMenu';
import { RecordPayment } from '@/components/payments/RecordPayment';
import { PageHeader } from '@/components/shell/PageHeader';
import {
  Alert,
  Badge,
  Button,
  Card,
  cx,
  Dots,
  EmailLink,
  pageFrom,
  paginate,
  Pagination,
  Table,
} from '@/components/ui';
import { requireArea } from '@/lib/auth/access';
import { may, mayOpen } from '@/lib/auth/areas';
import { tenantLogin } from '@/lib/auth/accounts';
import { inShort, tenantAutopays } from '@/lib/autopay/office';
import { autopayStatus, firstName } from '@/lib/homes/look';
import { ensureRentCharges } from '@/lib/ledger';
import { payableLeases } from '@/lib/ledger/received';
import { spanLabel } from '@/lib/ledger/statement';
import { leavingDates } from '@/lib/leases/close';
import { neverStarted, nextStart, spanOf } from '@/lib/leases/current';
import { loadEnding } from '@/lib/leases/ended';
import { listedTerm } from '@/lib/leases/format';
import { isOnItsWay } from '@/lib/leases/load-settings';
import { loadPeople } from '@/lib/leases/people';
import { canLeave } from '@/lib/leases/people-fields';
import { sessionChannel } from '@/lib/mail/channel';
import { listTenantRequests } from '@/lib/maintenance';
import { statusLabels } from '@/lib/maintenance/editor';
import { newRepairHref, repairHref } from '@/lib/maintenance/navigation';
import { inboxPath } from '@/lib/messages/core';
import { fileEntry } from '@/lib/storage/acts';
import { kindLabel } from '@/lib/storage/kinds';
import { listedFor } from '@/lib/storage/lists';
import { dateIn } from '@/lib/reader-day';
import { formatBytes, formatDate, formatMoney, initials } from '@/lib/tenants/format';
import { lastHome, stayOf, whileOn } from '@/lib/tenants/own-leases';
import { organizationTenants, type TenantDetail } from '@/lib/tenants/queries';
import { reminderWays } from '@/lib/tenants/reminders';
import { STATUS_LABEL, STATUS_TONE } from '@/lib/tenants/status';
import { EditLastDay, ReopenLease } from '../../leases/Ended';
import { PersonButton } from '../../leases/PeopleDialogs';
import { moveInAction, moveOutAction, updateTenantAction } from '../actions';
import { EditTenantForm, MoveOutDialog } from '../TenantForms';
import { tenantReturnHref } from '../navigation';
import { PaymentHistory } from '../PaymentHistory';
import { JumpLinks } from '@/components/ui/Tabs';
import { NoticeToast } from '@/components/ui/Toast';
import { LoginCard } from './LoginCard';
import { ReminderSettings } from './ReminderSettings';
import { TenantActions } from './TenantActions';
import styles from '../tenants.module.css';
import { unitName, wholeDays } from '@/lib/properties/format';

type Params = Promise<{ id: string }>;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** What is said about a payment after its name. */
const muted = (...words: (string | null)[]) =>
  words.filter(Boolean).map((said) => (
    <span key={said} className={styles.muted}>
      {said}
    </span>
  ));
/** Repairs listed here; the home's own list has the rest. */
const REPAIRS = 5;
/** Payments on one page of the history. */
const PAYMENTS = 6;
const LEASE_LABEL = {
  DRAFT: 'Draft',
  ACTIVE: 'Active',
  ENDED: 'Ended',
  TERMINATED: 'Terminated',
} as const;

function unitLabel(lease: TenantDetail['leases'][number]) {
  const { unit } = lease;
  return unit.isImplicit ? unit.property.name : `${unit.property.name} · ${unitName(unit.number)}`;
}

type Event = {
  at: Date;
  title: string;
  meta: string;
  note?: TenantDetail['tenant']['notes'][number];
};

/** What has happened, each with the day it was where somebody reads of it. The latest first. */
function history(detail: TenantDetail, zone?: string) {
  const events: Event[] = [];
  for (const note of detail.tenant.notes) {
    events.push({ at: note.createdAt, title: note.body, meta: `Note · ${note.authorName}`, note });
  }
  for (const lease of detail.leases) {
    if (lease.noticeGivenAt && whileOn(lease, lease.noticeGivenAt)) {
      events.push({
        at: lease.noticeGivenAt,
        title: `Notice given: ${unitLabel(lease)}`,
        meta: lease.moveOutDate ? `Move-out ${formatDate(lease.moveOutDate)}` : 'Notice to vacate',
      });
    }
  }
  for (const lease of detail.leases) {
    const label = unitLabel(lease);
    const { standing, leftOn } = lease;
    // Renewing is neither a move-out nor a move-in, and nor is a lease that was called off.
    const calledOff = neverStarted(lease);
    const sameHome = detail.leases.filter(
      (l) => l.unitId === lease.unitId && l.status !== 'DRAFT' && !neverStarted(l),
    );
    const renewal = sameHome.some((l) => l.from < lease.from && !l.leftOn);
    const renewed = !leftOn && sameHome.some((l) => l.from > lease.from);
    if (whileOn(lease, lease.createdAt)) {
      events.push({
        at: lease.createdAt,
        title: `Lease drafted: ${label}`,
        meta: LEASE_LABEL[standing],
      });
    }
    if (standing !== 'DRAFT' && !calledOff) {
      events.push({
        at: lease.from,
        title: `${renewal ? 'Renewal' : 'Move-in'}: ${label}`,
        meta:
          lease.from > lease.startDate
            ? `Lease began ${formatDate(lease.startDate)}`
            : 'Lease start date',
      });
    }
    if (!renewed && !calledOff && (standing === 'ENDED' || standing === 'TERMINATED')) {
      events.push({
        at: lease.until,
        title: `Move-out: ${label}`,
        meta: leftOn ? 'Others stayed' : LEASE_LABEL[standing],
      });
    }
    if (lease.signedAt && whileOn(lease, lease.signedAt)) {
      events.push({ at: lease.signedAt, title: 'Lease signed', meta: label });
    }
    // Payments are listed once, in Payment history; this feed keeps notes and lease milestones.
  }
  // Some are only known by their day, and so stand at its beginning.
  return events
    .map((event) => ({ ...event, on: dateIn(zone, event.at) }))
    .sort((a, b) => b.on.getTime() - a.on.getTime() || b.at.getTime() - a.at.getTime());
}

function PropertyCourtIcon() {
  return (
    <svg
      viewBox="0 0 40 40"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M5 35V11h10V5h10v6h10v24M3 35h34M11 17h4M25 17h4M11 24h4M25 24h4M18 35V23h4v12" />
    </svg>
  );
}

function DocumentIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M14 3H5v18h14V8zM14 3v5h5M9 13h6M9 17h4" />
    </svg>
  );
}

export default async function TenantDetailPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: SearchParams;
}) {
  const session = await requireArea('LEASING');
  const { id } = await params;
  const raw = await searchParams;
  const now = new Date();
  /** The day something happened, for whoever reads of it. */
  const onDay = (moment: Date) => formatDate(dateIn(session.zone, moment));
  // Not everybody who finds the tenants keeps the books, or looks after the repairs.
  const [money, fixes] = [may(session, 'MONEY'), may(session, 'REPAIRS')];
  const recording = money && raw.record !== undefined;
  // The form offers what is owed, so this month's rent has to be there.
  if (recording) await ensureRentCharges(session.organizationId, now);
  const detail = await organizationTenants(session.organizationId, undefined, now, {
    money,
    files: listedFor(session),
  }).detail(id);
  if (!detail) notFound();

  const { tenant, leases, currentLease, nextLease, owes } = detail;
  const homes = new Set(leases.map((lease) => lease.unitId)).size;
  const homesOwed = new Set(owes.map(({ lease }) => lease.unitId)).size;
  const editing = raw.edit === '1';
  const returnTo = tenantReturnHref(raw.returnTo);
  const profileHref = `/tenants/${tenant.id}?${new URLSearchParams({ returnTo })}`;
  const error = typeof raw.error === 'string' ? raw.error : undefined;
  const allPayments = leases
    .flatMap((lease) => lease.history.map((payment) => ({ payment, lease })))
    .sort((a, b) => (b.payment.date?.getTime() ?? 0) - (a.payment.date?.getTime() ?? 0));
  const payPage = pageFrom(
    typeof raw.payPage === 'string' ? raw.payPage : undefined,
    allPayments.length,
    PAYMENTS,
  );
  const payments = paginate(allPayments, payPage, PAYMENTS).map(({ payment, lease }) => ({
    payment: toPaymentView(payment),
    lease,
  }));
  const draftLease = leases.find(({ standing }) => standing === 'DRAFT');
  const activeLease = currentLease?.standing === 'ACTIVE' ? currentLease : undefined;
  const canPay = owes.length > 0 || leases.some(({ standing }) => standing === 'ACTIVE');
  const recordable = recording
    ? await payableLeases(
        session.organizationId,
        { tenants: { some: { tenantId: tenant.id } } },
        { now },
      )
    : [];
  // A renewal is a new lease, so the move-in is the first of this home's leases.
  const movedIn = leases
    .filter((l) => l.status === 'ACTIVE' && l.unitId === activeLease?.unitId && !l.leftOn)
    .reduce((first, { from }) => (from < first ? from : first), new Date(8.64e15));
  const stay = stayOf(leases);
  const left = activeLease || draftLease ? undefined : lastHome(leases, now);
  const docLeases = leases.filter((l) => l.documents.length > 0);
  const documentCount = docLeases.reduce((count, lease) => count + lease.documents.length, 0);
  // Of a lease that runs, with others on it: they can have left it alone, or come later than those.
  const shared = activeLease ?? (left?.leftOn ? left : undefined);
  const [login, channel, channels, repairs, autopays, ending, people] = await Promise.all([
    tenantLogin(session.organizationId, tenant.id),
    sessionChannel(session),
    money ? loadReminderChannels(session.organizationId) : null,
    fixes ? listTenantRequests(session.organizationId, tenant.id, REPAIRS + 1) : [],
    money
      ? tenantAutopays(session.organizationId, now, {
          leaseIds: leases.flatMap(({ id, standing }) => (standing === 'ACTIVE' ? id : [])),
        })
      : [],
    left && !left.leftOn ? loadEnding(session.organizationId, left.id, { now, money }) : null,
    shared ? loadPeople(session.organizationId, shared.id, { now, money }) : null,
  ]);
  const renter = people?.renters.find((one) => one.id === tenant.id);
  const together = shared &&
    people &&
    renter &&
    people.renters.length > 1 && { leaseId: shared.id, view: people, person: renter };
  const repairing = fixes && (Boolean(activeLease) || repairs.length > 0);
  const own = autopays.find(
    (one) => one.tenantId === tenant.id && one.unitId === activeLease?.unitId,
  );
  const autopay = own && inShort(own);
  const reminders = channels && reminderWays(tenant, channels);
  const leaving = activeLease ? leavingDates(activeLease, now) : null;
  const events = history(detail, session.zone);

  return (
    <div className={styles.scope}>
      <PageHeader
        title={tenant.name}
        back={{ href: returnTo, label: 'Tenants' }}
        actions={[
          { label: 'Message', href: inboxPath('LANDLORD', tenant.id) },
          { label: 'Edit profile', href: `${profileHref}&edit=1#edit-profile` },
          ...(currentLease ? [{ label: 'View lease', href: `/leases/${currentLease.id}` }] : []),
          nextLease
            ? { label: 'Next lease', href: `/leases/${nextLease.id}`, primary: true }
            : activeLease
              ? { label: 'Renew lease', href: `/leases/new?renew=${activeLease.id}`, primary: true }
              : !draftLease
                ? { label: 'Create lease', href: `/leases/new?tenant=${tenant.id}`, primary: true }
                : { label: 'View draft lease', href: `/leases/${draftLease.id}`, primary: true },
        ]}
      />

      {recordable.length > 0 && (
        <RecordPayment
          key={now.getTime()}
          leases={recordable}
          leaseId={(owes[0]?.lease ?? activeLease)?.id}
        />
      )}
      {error && <Alert tone="error">{error}</Alert>}
      {(raw.notice === 'added' ||
        raw.notice === 'updated' ||
        raw.notice === 'merged' ||
        raw.notice === 'lease-updated') && (
        <NoticeToast
          message={
            raw.notice === 'added'
              ? `${tenant.name} added.`
              : raw.notice === 'updated'
                ? 'Tenant profile updated.'
                : raw.notice === 'merged'
                  ? 'Tenants merged.'
                  : 'Lease updated.'
          }
          params={['notice']}
        />
      )}

      {editing && (
        <EditTenantForm
          tenant={{
            name: tenant.name,
            email: tenant.email,
            phone: tenant.phone,
            emergencyContactName: tenant.emergencyContactName,
            emergencyContactPhone: tenant.emergencyContactPhone,
            emergencyContactRelationship: tenant.emergencyContactRelationship,
          }}
          action={updateTenantAction.bind(null, tenant.id)}
          cancelHref={profileHref}
          returnTo={returnTo}
        />
      )}

      <section className={cx('card', styles.profile)} aria-label="Tenant overview">
        <span className={cx('avatar', styles.profileAvatar)}>{initials(tenant.name)}</span>
        <div className={styles.profileText}>
          <div className={styles.actions}>
            <Badge tone={STATUS_TONE[detail.status]}>{STATUS_LABEL[detail.status]}</Badge>
            {activeLease?.noticeGivenAt && <Badge tone="warning">Notice given</Badge>}
          </div>
          <p>
            <Dots
              items={
                currentLease
                  ? [
                      <Link key="home" href={`/properties/${currentLease.unit.property.id}`}>
                        {currentLease.unit.property.name}
                      </Link>,
                      !currentLease.unit.isImplicit && (
                        <Link
                          key="unit"
                          href={`/properties/${currentLease.unit.property.id}?unit=${encodeURIComponent(currentLease.unitId)}`}
                        >
                          {unitName(currentLease.unit.number)}
                        </Link>
                      ),
                      stay &&
                        wholeDays(
                          detail.status === 'PAST'
                            ? `${formatDate(stay.from)} – ${formatDate(stay.until)}`
                            : `Tenant since ${formatDate(stay.from)}`,
                        ),
                    ]
                  : 'Not assigned to a unit'
              }
            />
          </p>
        </div>
        {money && (
          <div className={styles.balance}>
            <p className={styles.meta}>Outstanding balance</p>
            <strong className={detail.balanceCents > 0 ? styles.dangerText : undefined}>
              {formatMoney(detail.balanceCents / 100)}
            </strong>
            {owes.map(({ lease, cents }) => (
              <Link key={lease.id} className={styles.link} href={`/leases/${lease.id}/ledger`}>
                {owes.length > 1
                  ? [
                      homesOwed > 1 && unitLabel(lease),
                      homesOwed < owes.length && spanLabel(spanOf(lease, now, nextStart(lease))),
                      formatMoney(cents / 100),
                    ]
                      .filter(Boolean)
                      .join(' · ')
                  : 'Open ledger'}{' '}
                →
              </Link>
            ))}
          </div>
        )}
      </section>

      <JumpLinks label="Tenant profile sections">
        <a href="#lease-summary">Lease</a>
        {money && <a href="#payment-history">Payments</a>}
        <a href="#tenant-documents">Documents</a>
        <a href="#move-dates">Move dates</a>
        <a href="#contact">Contact</a>
        {login && <a href="#login">Login</a>}
        {repairing && <a href="#tenant-repairs">Repairs</a>}
        <a href="#tenant-history">History</a>
      </JumpLinks>

      <div className="split">
        <div className="col">
          <Card id="lease-summary">
            <div className="card-header">
              <h2>Lease summary</h2>
              {currentLease && (
                <Link className={styles.link} href={`/leases/${currentLease.id}`}>
                  View lease →
                </Link>
              )}
            </div>
            {currentLease ? (
              <>
                <div className={styles.actions} style={{ justifyContent: 'space-between' }}>
                  <Link className={styles.person} href={`/leases/${currentLease.id}`}>
                    <span className={styles.fileIcon}>
                      <PropertyCourtIcon />
                    </span>
                    <span>
                      <strong>{unitLabel(currentLease)}</strong>
                      <small>
                        {currentLease.unit.property.type === 'MULTI_UNIT'
                          ? 'Multi-unit'
                          : 'Single-unit'}
                      </small>
                    </span>
                  </Link>
                  <Badge tone={activeLease ? 'success' : 'neutral'}>
                    {LEASE_LABEL[currentLease.standing]}
                  </Badge>
                </div>
                <div className={styles.rent}>
                  <div>
                    <p className={styles.meta}>Monthly rent</p>
                    <strong>{formatMoney(currentLease.monthlyRent)}</strong>
                  </div>
                  <div>
                    <p className={styles.meta}>Security deposit</p>
                    <strong>{formatMoney(currentLease.deposit)}</strong>
                  </div>
                </div>
                <dl className="kv">
                  <dt>Property</dt>
                  <dd>
                    <Link href={`/properties/${currentLease.unit.property.id}`}>
                      {currentLease.unit.property.name}
                    </Link>
                  </dd>
                  {!currentLease.unit.isImplicit && (
                    <>
                      <dt>Unit</dt>
                      <dd>
                        <Link
                          href={`/properties/${currentLease.unit.property.id}?unit=${encodeURIComponent(currentLease.unitId)}`}
                        >
                          {unitName(currentLease.unit.number)}
                        </Link>
                      </dd>
                    </>
                  )}
                  <dt>Term</dt>
                  <dd>
                    <Link href={`/leases/${currentLease.id}`}>
                      {wholeDays(listedTerm(currentLease, now, nextStart(currentLease)))}
                    </Link>
                  </dd>
                  {autopay && (
                    <>
                      <dt>Autopay</dt>
                      <dd className={styles.autopay}>
                        <span
                          className={autopay.trouble === 'failed' ? styles.dangerText : undefined}
                        >
                          {autopayStatus(autopay, now.toISOString().slice(0, 10))}
                        </span>
                        <StopAutopay
                          tenant={tenant}
                          unitId={own.unitId}
                          onItsWay={isOnItsWay(currentLease.payments)}
                          variant="text"
                        />
                      </dd>
                    </>
                  )}
                  <dt>Occupants</dt>
                  <dd>{currentLease.occupants ?? '—'}</dd>
                  {currentLease.noticeGivenAt && (
                    <>
                      <dt>Notice</dt>
                      <dd>
                        <strong>Notice given</strong> {formatDate(currentLease.noticeGivenAt)}
                        {currentLease.moveOutDate && (
                          <> · move-out {formatDate(currentLease.moveOutDate)}</>
                        )}
                      </dd>
                    </>
                  )}
                  <dt>Co-tenants</dt>
                  <dd>
                    {currentLease.tenants.filter((t) => t.tenantId !== tenant.id).length
                      ? currentLease.tenants
                          .filter((t) => t.tenantId !== tenant.id)
                          .map((t, index) => (
                            <span key={t.tenantId}>
                              {index > 0 && ', '}
                              <Link
                                href={`/tenants/${t.tenantId}?${new URLSearchParams({ returnTo })}`}
                              >
                                {t.tenant.name}
                              </Link>
                            </span>
                          ))
                      : 'None'}
                  </dd>
                </dl>
              </>
            ) : (
              <p className={styles.muted}>No lease yet.</p>
            )}
          </Card>

          {money && (
            <Card flush id="payment-history">
              <div className="card-header">
                <h2>Payment history</h2>
                <div className={styles.actions}>
                  {canPay && (
                    <Button
                      size="sm"
                      href={`${profileHref}&payPage=${payPage}&record=1`}
                      scroll={false}
                    >
                      Record payment
                    </Button>
                  )}
                  <Link
                    className={styles.link}
                    href={
                      currentLease
                        ? `/properties/${currentLease.unit.property.id}/payments?unit=${encodeURIComponent(currentLease.unitId)}`
                        : '/payments'
                    }
                  >
                    Open ledger →
                  </Link>
                </div>
              </div>
              <PaymentHistory count={payments.length} total={allPayments.length}>
                <Table mobile="cards" className={styles.payments}>
                  <thead>
                    <tr>
                      <th scope="col">Date</th>
                      <th scope="col">Description</th>
                      <th scope="col" className="num">
                        Amount
                      </th>
                      <th scope="col">Status</th>
                      <th scope="col" className="end">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {payments.length === 0 && (
                      <tr>
                        <td colSpan={5} className={styles.muted}>
                          No payments recorded.
                        </td>
                      </tr>
                    )}
                    {payments.map(({ payment, lease }, index) => {
                      const { returned, reason, note } = payment;
                      const pill = paymentPill(payment);
                      const on = {
                        id: lease.id,
                        balanceCents: lease.balanceCents,
                        active: lease.status === 'ACTIVE',
                      };
                      // On a phone the first ones are enough until somebody asks for more.
                      const more = index > 2 || undefined;
                      return (
                        <Fragment key={payment.id}>
                          <tr data-more={more}>
                            <th scope="row" data-cell="meta">
                              {payment.dateLabel}
                            </th>
                            <td data-cell="title">
                              <Dots
                                items={[
                                  homes > 1 && unitLabel(lease),
                                  <Link key="lease" href={`/leases/${lease.id}?tab=payments`}>
                                    {payment.reference}
                                  </Link>,
                                  ...muted(
                                    returned?.dateLabel ? `Returned ${returned.dateLabel}` : reason,
                                    note,
                                  ),
                                ]}
                              />
                            </td>
                            <td data-cell="amount" className="num">
                              {formatMoney(payment.amountCents / 100)}
                            </td>
                            <td data-cell="status">
                              <Badge tone={pill.tone}>{pill.label}</Badge>
                            </td>
                            <td data-cell="actions" className="end">
                              <PaymentMenu payment={payment} lease={on} />
                            </td>
                          </tr>
                          {payment.refunds.map((refund) => (
                            <tr key={refund.id} data-more={more} className={styles.refund}>
                              <td data-cell="meta">{refund.dateLabel}</td>
                              <td data-cell="title">
                                <Dots items={['Refund', ...muted(refund.method, refund.note)]} />
                              </td>
                              <td data-cell="amount" className="num">
                                −{formatMoney(refund.amountCents / 100)}
                              </td>
                              <td data-cell="status" />
                              <td data-cell="actions" className="end">
                                <RefundEdit
                                  payment={payment}
                                  refund={refund}
                                  lease={on}
                                  className="btn btn-ghost btn-sm"
                                />
                              </td>
                            </tr>
                          ))}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </Table>
              </PaymentHistory>
              <Pagination
                page={payPage}
                total={allPayments.length}
                size={PAYMENTS}
                noun="payments"
                href={(p) => `${profileHref}&payPage=${p}#payment-history`}
              />
            </Card>
          )}

          <Card id="tenant-documents" className={styles.stack} data-files tabIndex={-1}>
            <div className="card-header">
              <h2>Documents</h2>
              {documentCount > 0 && (
                <span className={styles.meta}>
                  {documentCount} {documentCount === 1 ? 'file' : 'files'}
                </span>
              )}
            </div>
            {docLeases.length === 0 && <p className={styles.muted}>No documents.</p>}
            {docLeases.map((lease) => (
              <section key={lease.id} aria-label={`Documents for ${unitLabel(lease)}`}>
                <Link className={styles.meta} href={`/leases/${lease.id}`}>
                  Lease: {unitLabel(lease)} ({spanLabel(spanOf(lease, now, nextStart(lease)))})
                </Link>
                {lease.documents.map((doc) => (
                  <div className={styles.file} key={doc.id}>
                    <span className={styles.fileIcon}>
                      <DocumentIcon />
                    </span>
                    <div>
                      <strong>{doc.name}</strong>
                      <small>
                        <Dots
                          items={[
                            kindLabel(doc.kind),
                            onDay(doc.createdAt),
                            formatBytes(doc.sizeBytes),
                          ]}
                        />
                      </small>
                    </div>
                    <div className={styles.actions}>
                      <Button href={`/api/files/${doc.id}/preview`} variant="secondary" size="sm">
                        Preview
                      </Button>
                      <Button href={`/api/files/${doc.id}/download`} variant="secondary" size="sm">
                        Download
                      </Button>
                      <FileMenu file={fileEntry(doc)!} className={styles.fileMenu} />
                    </div>
                  </div>
                ))}
              </section>
            ))}
          </Card>

          <Card id="move-dates" className={styles.stack}>
            <div className="card-header">
              <h2>Move-in / move-out</h2>
            </div>
            {draftLease && (
              <>
                <Alert>
                  {wholeDays(
                    `Lease for ${unitLabel(draftLease)} is drafted for ${formatDate(draftLease.startDate)}.`,
                  )}
                </Alert>
                <form action={moveInAction.bind(null, tenant.id)}>
                  <input type="hidden" name="leaseId" value={draftLease.id} />
                  <input type="hidden" name="returnTo" value={returnTo} />
                  <Button type="submit" variant="primary" block>
                    Move in
                  </Button>
                </form>
              </>
            )}
            {activeLease && (
              <>
                <p className={styles.muted}>
                  <Dots items={`Moved in ${formatDate(movedIn)} · ${unitLabel(activeLease)}`} />
                </p>
                <div className={styles.actions}>
                  {together && leaving && canLeave(together.view, together.person) ? (
                    <PersonButton what="Record move-out" {...together} everyone={leaving} />
                  ) : (
                    <MoveOutDialog
                      tenantName={tenant.name}
                      unitLabel={unitLabel(activeLease)}
                      leaseId={activeLease.id}
                      left={leaving}
                      returnTo={returnTo}
                      action={moveOutAction.bind(null, tenant.id)}
                    />
                  )}
                  {together && <PersonButton what="Edit dates" {...together} />}
                </div>
              </>
            )}
            {left && (
              <p className={styles.muted}>
                <Dots items={`Moved out ${formatDate(left.until)} · ${unitLabel(left)}`} />
              </p>
            )}
            {left && together && (
              <div className={styles.actions}>
                <PersonButton what="Edit dates" {...together} />
                <PersonButton what="Undo move-out" {...together} />
              </div>
            )}
            {left && ending && (
              <div className={styles.actions}>
                {ending.days && (
                  <EditLastDay leaseId={left.id} days={ending.days} label="Move-out date">
                    Edit date
                  </EditLastDay>
                )}
                {ending.reopen && (
                  <ReopenLease
                    leaseId={left.id}
                    placeLabel={unitLabel(left)}
                    reopen={ending.reopen}
                    movedOut
                  />
                )}
              </div>
            )}
            {!draftLease && !activeLease && !left && (
              <p className={styles.muted}>No move-in to record.</p>
            )}
          </Card>
        </div>

        <div className="col">
          <Card id="contact">
            <div className="card-header">
              <h2>Contact</h2>
            </div>
            <dl className="kv">
              <dt>Email</dt>
              <dd>
                {tenant.email ? (
                  <EmailLink address={tenant.email} />
                ) : (
                  <span className={styles.muted}>No email on file</span>
                )}
              </dd>
              <dt>Phone</dt>
              <dd>
                {tenant.phone ? (
                  <a href={`tel:${tenant.phone}`}>{tenant.phone}</a>
                ) : (
                  <span className={styles.muted}>No phone on file</span>
                )}
              </dd>
              <dt>Emergency</dt>
              <dd>
                {tenant.emergencyContactName ? (
                  <>
                    {tenant.emergencyContactName}
                    {tenant.emergencyContactRelationship && (
                      <span className={styles.muted}> ({tenant.emergencyContactRelationship})</span>
                    )}
                    {tenant.emergencyContactPhone && (
                      <>
                        <br />
                        <a href={`tel:${tenant.emergencyContactPhone}`}>
                          {tenant.emergencyContactPhone}
                        </a>
                      </>
                    )}
                  </>
                ) : (
                  '—'
                )}
              </dd>
            </dl>
          </Card>

          {login && (
            <LoginCard
              tenantId={tenant.id}
              name={tenant.name}
              login={login}
              mode={channel.mode}
              setUp={mayOpen(session, '/integrations')}
              paying={autopays.some((one) => one.tenantId === tenant.id)}
              editHref={`${profileHref}&edit=1#edit-profile`}
            />
          )}

          {(reminders?.email || reminders?.text) && (
            <ReminderSettings tenantId={tenant.id} who={firstName(tenant.name)} {...reminders} />
          )}

          {repairing && (
            <Card id="tenant-repairs">
              <div className="card-header">
                <h2>Repairs</h2>
                <div className={styles.actions}>
                  {activeLease && (
                    <Button
                      size="sm"
                      href={newRepairHref(
                        {
                          propertyId: activeLease.unit.property.id,
                          unitId: activeLease.unitId,
                          tenantId: tenant.id,
                        },
                        profileHref,
                      )}
                    >
                      New repair
                    </Button>
                  )}
                  {repairs.length > REPAIRS && (
                    <Link
                      className={styles.link}
                      href={`/properties/${repairs[0].propertyId}/maintenance${repairs[0].unitId ? `?unit=${encodeURIComponent(repairs[0].unitId)}` : ''}`}
                    >
                      All repairs →
                    </Link>
                  )}
                </div>
              </div>
              {repairs.length === 0 && <p className={styles.muted}>No repairs reported.</p>}
              {repairs.slice(0, REPAIRS).map((repair) => (
                <div className={styles.file} key={repair.id} id={`request-${repair.id}`}>
                  <div>
                    <Link href={repairHref(repair.id, profileHref)}>
                      <strong>{repair.title}</strong>
                    </Link>
                    <small>{onDay(repair.createdAt)}</small>
                  </div>
                  <Badge tone={statusTones[repair.status]}>{statusLabels[repair.status]}</Badge>
                </div>
              ))}
            </Card>
          )}

          <Card id="tenant-history" data-activity tabIndex={-1}>
            <div className="card-header">
              <h2>Notes and history</h2>
              <AddNote about={{ tenantId: tenant.id }} className="btn btn-secondary btn-sm">
                Add note
              </AddNote>
            </div>
            {events.length === 0 ? (
              <p className={styles.muted}>No activity yet.</p>
            ) : (
              <Latest
                className={styles.timeline}
                entries={events.map(({ on, title, meta, note }, i) => (
                  <li key={note?.id ?? i}>
                    <div>
                      <strong>{title}</strong>
                      <small>
                        <Dots items={[formatDate(on), meta, note?.editedAt && 'Edited']} />
                      </small>
                    </div>
                    {note && (
                      <NoteMenu
                        about={{ tenantId: tenant.id }}
                        note={{ id: note.id, text: note.body }}
                        className={styles.noteMenu}
                      />
                    )}
                  </li>
                ))}
              />
            )}
          </Card>
        </div>
      </div>

      <TenantActions id={tenant.id} name={tenant.name} returnTo={returnTo} />
    </div>
  );
}
