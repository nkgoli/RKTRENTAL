import { notFound, redirect } from 'next/navigation';
import { PageHeader } from '@/components/shell/PageHeader';
import { AutoSubmitSelect, Badge, Button } from '@/components/ui';
import { SummaryBand } from '@/components/ui/SummaryBand';
import { workspaceTabHref } from '@/components/workspace/routes';
import { RecordPayment } from '@/components/payments/RecordPayment';
import { RentLedgerRows } from '@/components/payments/RentLedger';
import { toLastPayment, toLedgerRows, toPaymentViews } from '@/components/payments/ledger-view';
import { ReminderWorkspace } from '@/components/notifications/ReminderWorkspace';
import { loadReminderChannels, loadReminderChoices } from '@/components/notifications/server';
import { requireManagerRole } from '@/lib/auth/access';
import { db } from '@/lib/db/client';
import { activeIntegration } from '@/lib/integrations/active';
import { findProvider } from '@/lib/integrations/catalog';
import {
  ensureRentCharges,
  leaseLedger,
  paymentsProviderLabel,
  periodLabel,
  takesPayment,
} from '@/lib/ledger';
import { payableLeases } from '@/lib/ledger/received';
import { formatMoney, spanLabel } from '@/lib/ledger/statement';
import { goesOn, nextStarts, spanOf } from '@/lib/leases/current';
import { earlierStarts, rentStarts } from '@/lib/leases/monthly';
import { leasesDb } from '@/lib/leases/queries';
import { rentSchedule, toLedgerCharge } from '@/lib/ledger/store';
import { leaseStatusBadge } from '../lease-view';
import { RentStartButton, UnchargedRent } from '../RentStart';
import { ledgerSummary } from './ledger-summary';
import styles from './ledger.module.css';
import { unitName } from '@/lib/properties/format';

export const dynamic = 'force-dynamic';

/**
 * One lease's full Rent ledger: scope, balance, every charge and payment, and the late-rent
 * reminder review (preview first; nothing is sent without the confirm step).
 */
export default async function LeaseLedgerPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ term?: string; record?: string }>;
}) {
  const session = await requireManagerRole();
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const now = new Date();
  await ensureRentCharges(session.organizationId, now);
  const lease = await leasesDb(session.organizationId).detail(id);
  if (!lease) notFound();
  const terms = await db.lease.findMany({
    where: { organizationId: session.organizationId, unitId: lease.unitId },
    select: {
      id: true,
      unitId: true,
      startDate: true,
      endDate: true,
      term: true,
      moveOutDate: true,
      status: true,
    },
    orderBy: { startDate: 'desc' },
  });
  const starts = nextStarts(terms);
  const spanOn = (term: (typeof terms)[number]) => spanOf(term, now, starts.get(term.id));
  // The term picker only moves between leases on this unit in this organization.
  if (query.term && query.term !== lease.id && terms.some((t) => t.id === query.term))
    redirect(`/leases/${encodeURIComponent(query.term)}/ledger`);

  const [{ connection }, choices, channels] = await Promise.all([
    activeIntegration(session.organizationId, 'payments', ['stripe', 'mock']),
    loadReminderChoices(session.organizationId, { unitId: lease.unitId }),
    loadReminderChannels(session.organizationId),
  ]);
  const property = lease.unit.property;
  const title = property.name + (lease.unit.isImplicit ? '' : ` · ${unitName(lease.unit.number)}`);
  const ledger = leaseLedger(lease, now);
  const rows = toLedgerRows(ledger.rows);
  const payments = toPaymentViews(ledger.payments);
  const lastPayment = toLastPayment(ledger.lastPayment);
  const summary = ledgerSummary(ledger);
  const span = spanOn(lease);
  const next =
    lease.status === 'ACTIVE' ? await leasesDb(session.organizationId).next(lease) : null;
  const status = leaseStatusBadge(lease, now, next);
  const sandbox = connection?.provider === 'mock';
  const providerName = connection
    ? (findProvider(connection.kind, connection.provider)?.name ?? connection.provider)
    : null;
  const providerLabel = paymentsProviderLabel(connection, providerName);
  const leaseHref = `/leases/${lease.id}`;
  const propertyPayments = workspaceTabHref(property.id, 'payments');
  const unitPayments = workspaceTabHref(property.id, 'payments', lease.unitId);
  const tenantNames = lease.tenants.map(({ tenant }) => tenant.name).join(', ');
  const reminderChoices = choices.filter((c) => c.id === lease.id);
  const period = periodLabel(lease, ledger.rows);
  const charges = lease.charges.map(toLedgerCharge);
  const uncharged = goesOn(lease) ? rentStarts(rentSchedule(lease), charges, now) : [];
  const earlier = earlierStarts(lease, charges, now);
  const recordable =
    query.record === undefined
      ? []
      : await payableLeases(session.organizationId, { id: lease.id }, { now });

  return (
    <>
      {recordable.length > 0 && <RecordPayment key={now.getTime()} leases={recordable} />}
      <PageHeader
        title={tenantNames ? `${title} · ${tenantNames}` : title}
        back={{ href: unitPayments, label: 'Payments' }}
        // The Leases section's "Create lease" shortcut does not belong on a ledger.
        actions={[]}
        meta={[
          lease.eSignStatus === 'SIGNED' ? 'Signed lease' : 'Lease not fully signed',
          span.monthly ? 'Month to month' : spanLabel(span),
          `${lease.graceDays}-day grace period`,
        ].join(' · ')}
      />
      <div className={styles.page}>
        <div className={styles.scopeBar}>
          <nav className={styles.scopeNav} aria-label="Ledger scope">
            <span className={styles.scopeLabel}>Ledger scope</span>
            <span className={styles.segmented}>
              <a href={propertyPayments}>Property</a>
              {!lease.unit.isImplicit && <a href={unitPayments}>Unit</a>}
              <a href={`${leaseHref}/ledger`} aria-current="page">
                Lease
              </a>
            </span>
          </nav>
          <form className={styles.termForm} method="get" action={`${leaseHref}/ledger`}>
            <label>
              <span>Lease term</span>
              <AutoSubmitSelect name="term" defaultValue={lease.id}>
                {terms.map((t) => (
                  <option key={t.id} value={t.id}>
                    {spanLabel(spanOn(t))} · {t.status.toLowerCase()}
                  </option>
                ))}
              </AutoSubmitSelect>
            </label>
            <noscript>
              <button className="btn btn-secondary btn-sm" type="submit">
                Open term
              </button>
            </noscript>
          </form>
          <span className={styles.scopeBadges}>
            <Badge tone={status.tone}>
              {lease.status === 'ACTIVE' && status.tone === 'success'
                ? 'Active lease'
                : status.label}
            </Badge>
            <Badge tone={sandbox ? 'warning' : providerName ? 'success' : 'neutral'}>
              {providerLabel}
            </Badge>
          </span>
        </div>

        <SummaryBand
          scene="payments"
          eyebrow="Balance due"
          value={formatMoney(summary.balanceDueCents)}
          detail={
            <>
              {summary.lateCount > 0 ? (
                <span className={styles.danger}>
                  {summary.lateCount} late {summary.lateCount === 1 ? 'charge' : 'charges'} ·{' '}
                  {formatMoney(summary.lateCents)} past grace
                </span>
              ) : summary.openCount > 0 ? (
                <span>
                  {summary.openCount} open {summary.openCount === 1 ? 'charge' : 'charges'} ·{' '}
                  {formatMoney(summary.openCents)} due, within grace
                </span>
              ) : (
                <span>No open charges</span>
              )}
              {summary.pendingCents > 0 && (
                <span> · {formatMoney(summary.pendingCents)} pending, not deducted</span>
              )}
            </>
          }
          footer={
            takesPayment(lease.status, ledger.balanceCents) && (
              <Button size="sm" href={`${leaseHref}/ledger?record=1`} scroll={false}>
                Record payment
              </Button>
            )
          }
          stats={[
            {
              label: 'Last payment',
              value: lastPayment ? formatMoney(lastPayment.amountCents) : 'None yet',
              detail: lastPayment ? `Received ${lastPayment.dateLabel}` : undefined,
            },
            { label: 'Credit on account', value: formatMoney(summary.creditCents) },
          ]}
        />

        <section className={styles.card} aria-labelledby="charge-ledger">
          <div className={styles.cardHead}>
            <h2 id="charge-ledger">Charge ledger</h2>
            <span className={styles.headLinks}>
              <a className={styles.goLink} href={leaseHref}>
                Lease workspace <span aria-hidden="true">→</span>
              </a>
            </span>
          </div>
          {uncharged.length > 0 && (
            <UnchargedRent leaseId={lease.id} placeLabel={title} starts={uncharged} />
          )}
          <RentLedgerRows
            groups={[
              {
                id: lease.id,
                heading: title,
                meta: period,
                balanceCents: ledger.balanceCents,
                active: lease.status === 'ACTIVE',
                rows,
                payments,
              },
            ]}
            groupHeadings={false}
            reminderHrefs={{ [lease.id]: '#reminder-review' }}
          />
          <div className={styles.caption}>
            <p>
              Term to date · {formatMoney(ledger.chargedCents)} charged ·{' '}
              {formatMoney(ledger.paidCents)} paid
            </p>
            {earlier.length > 0 && (
              <RentStartButton
                leaseId={lease.id}
                placeLabel={title}
                starts={earlier}
                kind="earlier"
              />
            )}
          </div>
        </section>

        <section
          className={styles.reminders}
          id="reminder-review"
          aria-labelledby="reminder-review-heading"
        >
          <h2 id="reminder-review-heading" className="eyebrow">
            Late-rent reminder
          </h2>
          {reminderChoices.length ? (
            <ReminderWorkspace
              choices={reminderChoices}
              channels={channels}
              lockedLeaseId={lease.id}
              storageKey={`payment-reminder:${session.organizationId}:${session.subjectId}`}
            />
          ) : (
            <p className={styles.muted}>Reminders are available once the lease is active.</p>
          )}
        </section>
      </div>
    </>
  );
}
