import Link from 'next/link';
import { EmptyState } from '@/components/RouteStates';
import { PageHeader } from '@/components/shell/PageHeader';
import { NoticeToast } from '@/components/ui/Toast';
import { Table } from '@/components/ui/Table';
import { RowMenu } from '@/components/ui/RowMenu';
import { ConfirmButton } from '@/components/ui/ConfirmDialog';
import { AutoSubmitSelect } from '@/components/ui/AutoSubmitSelect';
import { Badge, Avatar } from '@/components/ui/Badge';
import { Dots } from '@/components/ui/Dots';
import type { BadgeTone } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { SummaryBand } from '@/components/ui/SummaryBand';
import { Pagination, pageFrom, paginate } from '@/components/ui/Pagination';
import { Progress } from '@/components/ui/Feedback';
import { requireArea } from '@/lib/auth/access';
import { may } from '@/lib/auth/areas';
import { forMonth, tenantAutopays } from '@/lib/autopay/office';
import { RecordPayment } from '@/components/payments/RecordPayment';
import { ScopeLine } from '@/components/workspace/ScopeLine';
import { scopeFilterFrom, scopeQuery, unitScopeWhere } from '@/lib/workspace/scope';
import {
  addMonths,
  ensureRentCharges,
  formatUsd,
  loadPaymentsOverview,
  monthKey,
  monthStart,
  percentPaid,
  type RentRollRow,
  type RentStatus,
} from '@/lib/ledger';
import { payableLeases } from '@/lib/ledger/received';
import { providerOf } from '@/lib/payments/provider';
import { applyLateFeeAction, refundPaymentAction, runPayoutsAction } from './actions';

import { parseMonthInput } from '@/lib/returns/period';
import { unitName } from '@/lib/properties/format';
import styles from './payments.module.css';

export const dynamic = 'force-dynamic';

type SearchParams = Promise<{
  month?: string;
  filter?: string;
  record?: string;
  notice?: string;
  propertyId?: string;
  unitId?: string;
  page?: string;
  size?: string;
}>;

const notices: Record<string, { tone: 'success' | 'warning'; text: string }> = {
  'fee-applied': { tone: 'success', text: 'Late fee added to the tenant ledger.' },
  'fee-already-applied': { tone: 'warning', text: 'A late fee was already applied this month.' },
  'fee-in-grace': { tone: 'warning', text: 'Rent is still inside its grace period.' },
  'fee-paid': { tone: 'warning', text: 'Rent is paid, so no late fee applies.' },
  'fee-no-fee': { tone: 'warning', text: 'This lease does not charge a late fee.' },
  'fee-no-rent-charge': { tone: 'warning', text: 'There is no rent charge for that month.' },
  'fee-failed': { tone: 'warning', text: 'The late fee could not be added.' },
  refunded: { tone: 'success', text: 'Payment refunded.' },
  'refund-duplicate': { tone: 'success', text: 'That refund was already processed.' },
  'refund-failed': { tone: 'warning', text: 'The refund could not be processed.' },
  'payouts-sent': { tone: 'success', text: 'Owner payouts sent.' },
  'payouts-none': { tone: 'success', text: 'No owner payouts are waiting to be sent.' },
};

const badge: Record<RentStatus, { tone: BadgeTone; label: string }> = {
  PAID: { tone: 'success', label: 'Paid' },
  PENDING: { tone: 'warning', label: 'Pending' },
  LATE: { tone: 'danger', label: 'Late' },
};

/** Rent that a manager let go is settled, and nobody paid it. */
const badgeOf = ({ status, rentCents }: RentRollRow) =>
  status === 'PAID' && !rentCents ? ({ tone: 'neutral', label: 'Waived' } as const) : badge[status];

const monthLabel = (month: string) =>
  monthStart(month).toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
const shortDate = (date: Date) =>
  date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

function filterRows(rows: RentRollRow[], filter: string) {
  if (filter === 'paid') return rows.filter((r) => r.status === 'PAID');
  if (filter === 'open') return rows.filter((r) => r.status !== 'PAID' || r.outstandingCents > 0);
  if (filter === 'late') return rows.filter((r) => r.status === 'LATE');
  return rows;
}

export default async function PaymentsPage({ searchParams }: { searchParams: SearchParams }) {
  const session = await requireArea('MONEY');
  const params = await searchParams;
  const now = new Date();
  const month = parseMonthInput(params.month) ? (params.month as string) : monthKey(now);
  const scope = scopeFilterFrom(params);
  const scopeParams = scopeQuery(scope).toString();
  const scopeSuffix = scopeParams ? `&${scopeParams}` : '';
  const filter = ['paid', 'open', 'late'].includes(params.filter ?? '')
    ? (params.filter as string)
    : 'all';

  // Idempotent: only creates rent charges that do not exist yet.
  await ensureRentCharges(session.organizationId, now);
  const [overview, autopays, provider] = await Promise.all([
    loadPaymentsOverview(session.organizationId, month, now, undefined, scope),
    tenantAutopays(session.organizationId, now),
    providerOf(session.organizationId),
  ]);
  // Only test payments are sent on from here. Else the owners get theirs by hand, and it is kept here.
  const sendsPayouts = Boolean(provider?.payout);
  const payoutLabel = sendsPayouts ? 'Send payouts' : 'Mark as sent';
  const filtered = filterRows(overview.rows, filter);
  const size = [25, 50, 100].includes(Number(params.size)) ? Number(params.size) : 25;
  const page = pageFrom(params.page, filtered.length, size);
  const rows = paginate(filtered, page, size);
  const filterQuery = filter === 'all' ? '' : `&filter=${filter}`;
  const notice = params.notice ? notices[params.notice] : undefined;
  const recording = params.record !== undefined;
  const recordable = recording
    ? await payableLeases(session.organizationId, unitScopeWhere(scope), { now })
    : [];
  // The form opens over the list as it is.
  const recordHref = (leaseId: string) =>
    `/payments?month=${month}${filterQuery}${scopeSuffix}&size=${size}&page=${page}&record=${leaseId}`;
  // A lease and its ledger are one page for those who work with leases.
  const leasing = may(session, 'LEASING');
  const ledgerHref = (leaseId: string) =>
    leasing ? `/leases/${leaseId}?tab=payments` : `/leases/${leaseId}/ledger`;
  const returnFields = (
    <>
      <input type="hidden" name="month" value={month} />
      <input type="hidden" name="filter" value={filter} />
      {scope.propertyId && <input type="hidden" name="propertyId" value={scope.propertyId} />}
      {scope.unitId && <input type="hidden" name="unitId" value={scope.unitId} />}
    </>
  );
  const chip = (value: string, label: string) => (
    <Link
      key={value}
      aria-current={filter === value ? 'true' : undefined}
      className={`chip${filter === value ? ' active' : ''}`}
      href={`/payments?month=${month}${value === 'all' ? '' : `&filter=${value}`}${scopeSuffix}`}
    >
      {label} ({filterRows(overview.rows, value).length})
    </Link>
  );
  const { rentDueCents, rentPaidCents } = overview;
  const collectedPercent = percentPaid(rentPaidCents, rentDueCents);
  const paidOut = overview.payouts.reduce((s, p) => s + p.paidOutCents, 0);
  const payoutShare = Math.round(
    (paidOut / Math.max(1, paidOut + overview.payoutReadyCents)) * 100,
  );
  const payoutRows = overview.payouts.filter((payout) => payout.collectedCents > 0);
  const idlePayouts = overview.payouts.filter((payout) => payout.collectedCents === 0);
  // One owner across every property: name them once in the header instead of on each row.
  const owners = new Set(payoutRows.map((payout) => payout.ownerName));
  const soleOwner = owners.size === 1 ? [...owners][0] : null;
  const leases = (count: number) => `${count} ${count === 1 ? 'lease' : 'leases'}`;
  const filterHref = (value: string) => `/payments?month=${month}&filter=${value}${scopeSuffix}`;
  const isCurrentMonth = month === monthKey(now);

  return (
    <>
      <ScopeLine organizationId={session.organizationId} filter={scope} tab="payments" />
      <PageHeader
        title="Payments"
        meta={`${overview.rows.length} active ${overview.rows.length === 1 ? 'lease' : 'leases'}`}
        actions={[
          { label: 'Reminders', href: `/notifications?${scopeQuery(scope)}` },
          { label: 'Payment settings', href: '/payments/settings' },
          {
            label: 'Record payment',
            icon: 'plus',
            href: recordHref('1'),
            primary: true,
          },
        ]}
      />
      {notice && (
        <NoticeToast tone={notice.tone === 'warning' ? 'error' : 'success'} message={notice.text} />
      )}

      <SummaryBand
        label={`Payment totals for ${monthLabel(month)}`}
        eyebrow={`Collected · ${monthLabel(month)}`}
        value={formatUsd(rentPaidCents)}
        detail={`of ${formatUsd(rentDueCents)} rent due`}
        progress={{ label: `${collectedPercent}% collected`, value: collectedPercent }}
        stats={[
          {
            label: 'Outstanding',
            value: formatUsd(overview.outstandingCents),
            detail: leases(overview.openCount),
            href: overview.openCount ? filterHref('open') : undefined,
          },
          {
            label: 'Late',
            value: formatUsd(overview.lateCents),
            detail: `${leases(overview.lateCount)} past grace`,
            href: overview.lateCount ? filterHref('late') : undefined,
          },
        ]}
      />
      {recording && (
        <RecordPayment key={now.getTime()} leases={recordable} leaseId={params.record} />
      )}

      <section className="card flush">
        <div className="card-header">
          <h3>Rent roll</h3>
          <nav className={styles.period} aria-label="Rent month">
            {!isCurrentMonth && (
              <a
                className="chip"
                href={`/payments?month=${monthKey(now)}${filterQuery}${scopeSuffix}`}
              >
                This month
              </a>
            )}
            <a
              className={`chip ${styles.step}`}
              aria-label="Previous month"
              href={`/payments?month=${addMonths(month, -1)}${filterQuery}${scopeSuffix}`}
            >
              ‹
            </a>
            <span className={styles.month}>{monthLabel(month)}</span>
            <a
              className={`chip ${styles.step}`}
              aria-label="Next month"
              href={`/payments?month=${addMonths(month, 1)}${filterQuery}${scopeSuffix}`}
            >
              ›
            </a>
          </nav>
        </div>
        <div className={styles.filters}>
          <nav className="chips" aria-label="Rent status">
            {chip('all', 'All')}
            {chip('paid', 'Paid')}
            {chip('open', 'Open')}
            {chip('late', 'Late')}
          </nav>
          <form action="/payments" method="get" className={styles.pageSize}>
            {returnFields}
            <label>
              Rows per page{' '}
              <AutoSubmitSelect name="size" defaultValue={size}>
                {[25, 50, 100].map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </AutoSubmitSelect>
            </label>
          </form>
        </div>
        <div className={styles.tableScroll} role="region" aria-label="Rent roll" tabIndex={0}>
          <Table mobile="cards" className={styles.table} aria-label="Rent roll">
            <thead>
              <tr>
                <th scope="col">Tenant</th>
                <th scope="col">Property</th>
                <th scope="col" className="num">
                  Rent
                </th>
                <th scope="col">Status</th>
                <th scope="col" className="end">
                  Action
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr>
                  <td colSpan={5}>
                    <EmptyState
                      title="No rent charges in this view"
                      action="View leases"
                      href="/leases"
                    />
                  </td>
                </tr>
              )}
              {rows.map((row) => {
                const b = badgeOf(row);
                const autopay =
                  row.status === 'PAID' ? null : forMonth(autopays, row.leaseId, month);
                return (
                  <tr key={row.leaseId} data-lease={row.leaseId} className="row-link">
                    <td data-cell="title">
                      <div className="cell-main">
                        <Avatar initials={row.initials} size="sm" />
                        <div>
                          <strong>
                            <Link
                              className="row-anchor"
                              href={ledgerHref(row.leaseId)}
                              style={{ color: 'inherit' }}
                            >
                              {row.tenantName}
                            </Link>
                          </strong>
                        </div>
                      </div>
                    </td>
                    <td data-cell="meta">
                      <Dots
                        lines
                        items={[
                          row.propertyName,
                          row.singleUnit ? 'Single-unit' : unitName(row.unitLabel),
                        ]}
                      />
                    </td>
                    <td data-cell="amount" className="num">
                      {formatUsd(row.rentCents)}
                      {row.outstandingCents > 0 && row.outstandingCents !== row.rentCents && (
                        <small className="muted" style={{ display: 'block' }}>
                          {formatUsd(row.outstandingCents)} owed
                        </small>
                      )}
                    </td>
                    <td data-cell="status">
                      <Badge tone={b.tone}>{b.label}</Badge>
                      {autopay && (
                        <small className={autopay === 'failed' ? styles.failed : styles.autopay}>
                          {autopay === 'failed'
                            ? 'Autopay failed'
                            : `Autopay ${shortDate(autopay)}`}
                        </small>
                      )}
                    </td>
                    <td data-cell="actions" className="end">
                      {row.status !== 'PAID' && (
                        <Button
                          size="sm"
                          variant="secondary"
                          href={recordHref(row.leaseId)}
                          scroll={false}
                        >
                          Record payment
                        </Button>
                      )}
                      <RowMenu label={`Actions for ${row.tenantName}`}>
                        <Link href={ledgerHref(row.leaseId)}>Open ledger</Link>
                        {row.status === 'LATE' && (
                          // Opens the review only: /notifications rechecks the balance and
                          // contacts, and nothing is sent until the manager confirms there.
                          <Link
                            href={`/notifications?leaseId=${row.leaseId}${row.tenantId ? `&tenantId=${row.tenantId}` : ''}&from=rent-roll${scopeSuffix}`}
                          >
                            Send late-rent reminder
                          </Link>
                        )}
                        {row.status === 'LATE' && row.lateFeeCents > 0 && (
                          <ConfirmButton
                            label="Add late fee"
                            title={`Add late fee for ${row.tenantName}?`}
                            description={`Adds ${formatUsd(row.lateFeeCents)} for ${monthLabel(month)}.`}
                            confirmLabel="Add late fee"
                            action={applyLateFeeAction}
                            fields={{
                              leaseId: row.leaseId,
                              month,
                              filter,
                              propertyId: scope.propertyId,
                              unitId: scope.unitId,
                            }}
                          />
                        )}
                        {row.lateFeeApplied && <small className="muted">Late fee applied</small>}
                        {row.status === 'PAID' && row.lastPaymentId && (
                          <ConfirmButton
                            label="Refund"
                            title={`Refund payment for ${row.tenantName}?`}
                            description={`The last payment of ${formatUsd(row.lastPaymentCents)} goes back${
                              row.lastCardFeeCents > 0
                                ? `, with the ${formatUsd(row.lastCardFeeCents)} card fee`
                                : ''
                            }.`}
                            confirmLabel="Refund payment"
                            action={refundPaymentAction}
                            fields={{
                              paymentId: row.lastPaymentId,
                              month,
                              filter,
                              propertyId: scope.propertyId,
                              unitId: scope.unitId,
                            }}
                          />
                        )}
                      </RowMenu>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        </div>
        <Pagination
          page={page}
          total={filtered.length}
          size={size}
          noun="leases"
          href={(p) =>
            `/payments?month=${month}${filterQuery}${scopeSuffix}&size=${size}&page=${p}`
          }
        />
      </section>

      <section className="card" aria-labelledby="owner-payouts-heading">
        <div className={`card-header ${styles.payoutHead}`}>
          <div>
            <div className={styles.payoutTitle}>
              <h3 id="owner-payouts-heading">Owner payouts</h3>
              <Badge tone={overview.payoutReadyCents ? 'warning' : 'success'}>
                {overview.payoutReadyCents ? 'Ready to send' : 'On schedule'}
              </Badge>
            </div>
            <p className={styles.payoutTotal}>
              <Dots
                items={[
                  `${formatUsd(overview.payoutReadyCents)} ready`,
                  paidOut > 0 && `${formatUsd(paidOut)} sent`,
                  soleOwner,
                ]}
              />
            </p>
          </div>
          <ConfirmButton
            label={payoutLabel}
            size="sm"
            title={sendsPayouts ? 'Send owner payouts?' : 'Mark owner payouts as sent?'}
            description={`Records ${formatUsd(overview.payoutReadyCents)} in owner payouts for ${monthLabel(month)}.`}
            confirmLabel={payoutLabel}
            tone="primary"
            disabled={overview.payoutReadyCents === 0}
            action={runPayoutsAction}
            fields={{ month, filter, propertyId: scope.propertyId, unitId: scope.unitId }}
          />
        </div>
        {paidOut > 0 && <Progress value={payoutShare} label="Owner payout share" />}
        {overview.unsent.length > 0 && (
          <ul className={styles.unsent} aria-label="Other months">
            {overview.unsent.map((open) => (
              <li key={open.month}>
                <Link href={`/payments?month=${open.month}${scopeSuffix}`}>
                  {monthLabel(open.month)}
                </Link>
                <span>{formatUsd(open.readyCents)} to send</span>
              </li>
            ))}
          </ul>
        )}
        {payoutRows.length > 0 && (
          <ul className={styles.payouts} aria-label="Ready by property">
            {payoutRows.map((payout) => {
              const meta = [
                soleOwner ? null : (payout.ownerName ?? 'No owner assigned'),
                payout.paidOutCents > 0
                  ? `${formatUsd(payout.collectedCents)} collected · ${formatUsd(payout.paidOutCents)} sent`
                  : null,
              ].filter(Boolean);
              return (
                <li key={payout.propertyId}>
                  <span>
                    <Link href={`/properties/${payout.propertyId}`}>{payout.propertyName}</Link>
                    {meta.length > 0 && (
                      <small>
                        <Dots items={meta} />
                      </small>
                    )}
                  </span>
                  <strong>{formatUsd(payout.readyCents)}</strong>
                </li>
              );
            })}
          </ul>
        )}
        {idlePayouts.length > 0 && (
          <details className={styles.idle}>
            <summary>
              {idlePayouts.length} {idlePayouts.length === 1 ? 'property' : 'properties'} with
              nothing to send
            </summary>
            <ul>
              {idlePayouts.map((payout) => (
                <li key={payout.propertyId}>
                  <Link href={`/properties/${payout.propertyId}`}>{payout.propertyName}</Link>
                </li>
              ))}
            </ul>
          </details>
        )}
        {overview.recentPayouts.length > 0 && (
          <div className={styles.recent}>
            <h4>Last payouts</h4>
            <ul className={styles.payoutHistory}>
              {overview.recentPayouts.slice(0, 3).map((payout) => (
                <li key={payout.id}>
                  <time dateTime={payout.createdAt.toISOString()}>
                    {shortDate(payout.createdAt)}
                  </time>
                  <span className="muted">{payout.status}</span>
                  <strong>{formatUsd(payout.amountCents)}</strong>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
    </>
  );
}
