import { notFound, redirect } from 'next/navigation';
import { PageHeader } from '@/components/shell/PageHeader';
import { WayTo } from '@/components/shell/WayTo';
import { AutoSubmitSelect, Badge, Button, Dots } from '@/components/ui';
import { SummaryBand } from '@/components/ui/SummaryBand';
import { workspaceTabHref } from '@/components/workspace/routes';
import { AddCharge } from '@/components/payments/ChargeDialog';
import { LeaseSettings } from '@/components/payments/LeaseSettings';
import { MonthlyCharges } from '@/components/payments/MonthlyCharges';
import { RecordPayment } from '@/components/payments/RecordPayment';
import { RentLedgerRows } from '@/components/payments/RentLedger';
import { toLastPayment, toLedgerRows, toPaymentViews } from '@/components/payments/ledger-view';
import { ReminderWorkspace } from '@/components/notifications/ReminderWorkspace';
import { loadReminderChannels, loadReminderChoices } from '@/components/notifications/server';
import { requireArea } from '@/lib/auth/access';
import { db } from '@/lib/db/client';
import { isSigned } from '@/lib/esign/types';
import { ensureRentCharges, leaseLedger, periodLabel } from '@/lib/ledger';
import { extraViews } from '@/lib/ledger/extras';
import { leaseName, payableLeases } from '@/lib/ledger/received';
import { formatMoney, spanLabel } from '@/lib/ledger/statement';
import { rentToday } from '@/lib/ledger/steps';
import { goesOn, nextStarts, spanOf } from '@/lib/leases/current';
import { loadLeaseSettings } from '@/lib/leases/load-settings';
import { earlierStarts, rentStarts } from '@/lib/leases/monthly';
import { leasesDb } from '@/lib/leases/queries';
import { rentSchedule, toLedgerCharge } from '@/lib/ledger/store';
import { countedFrom, leaseStatusBadge } from '../lease-view';
import { RentStartButton, UnchargedRent } from '../RentStart';
import { ledgerSummary } from './ledger-summary';
import styles from './ledger.module.css';
import { onlineLabel, providerOf } from '@/lib/payments/provider';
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
  const session = await requireArea('MONEY');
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
  const next =
    lease.status === 'ACTIVE' ? await leasesDb(session.organizationId).next(lease) : null;
  const counted = countedFrom(now, session.zone, next);
  const spanOn = (term: (typeof terms)[number]) => spanOf(term, counted, starts.get(term.id));
  // The term picker only moves between leases on this unit in this organization.
  if (query.term && query.term !== lease.id && terms.some((t) => t.id === query.term))
    redirect(`/leases/${encodeURIComponent(query.term)}/ledger`);

  const [provider, settings, choices, channels] = await Promise.all([
    providerOf(session.organizationId),
    loadLeaseSettings(lease, now),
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
  const status = leaseStatusBadge(lease, now, next, counted);
  const online = onlineLabel(lease.onlineOff ? null : provider);
  const leaseHref = `/leases/${lease.id}`;
  const propertyPayments = workspaceTabHref(property.id, 'payments');
  const unitPayments = workspaceTabHref(property.id, 'payments', lease.unitId);
  const tenantNames = lease.tenants.map(({ tenant }) => tenant.name).join(', ');
  const reminderChoices = choices.filter((c) => c.id === lease.id);
  const period = periodLabel(lease, ledger.rows);
  const charges = lease.charges.map(toLedgerCharge);
  const schedule = rentSchedule(lease);
  const extras = lease.status === 'ACTIVE' ? extraViews(schedule, charges, now) : [];
  const uncharged = goesOn(lease) ? rentStarts(schedule, charges, now) : [];
  const earlier = earlierStarts(lease, charges, now);
  const recordable =
    query.record === undefined
      ? []
      : await payableLeases(session.organizationId, { id: lease.id }, { now, settled: true });

  return (
    <>
      {recordable.length > 0 && <RecordPayment key={now.getTime()} leases={recordable} />}
      <PageHeader
        title={tenantNames ? `${title} · ${tenantNames}` : title}
        back={{ href: unitPayments, label: 'Payments' }}
        // The Leases section's "Create lease" shortcut does not belong on a ledger.
        actions={[]}
        meta={[
          isSigned(lease.eSignStatus) ? 'Signed lease' : 'Lease not fully signed',
          span.monthly ? 'Month to month' : spanLabel(span),
          `${lease.graceDays}-day grace period`,
        ].join(' · ')}
      />
      <div className={styles.page}>
        <div className={styles.scopeBar}>
          <nav className="segmented" aria-label="Ledger scope">
            <a href={propertyPayments}>Property</a>
            {!lease.unit.isImplicit && <a href={unitPayments}>Unit</a>}
            <a href={`${leaseHref}/ledger`} aria-current="page">
              Lease
            </a>
          </nav>
          <form className={styles.termForm} method="get" action={`${leaseHref}/ledger`}>
            <AutoSubmitSelect name="term" aria-label="Lease term" defaultValue={lease.id}>
              {terms.map((t) => (
                <option key={t.id} value={t.id}>
                  {spanLabel(spanOn(t))} · {t.status.toLowerCase()}
                </option>
              ))}
            </AutoSubmitSelect>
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
            <Badge tone={online.tone}>{online.text}</Badge>
          </span>
        </div>

        <SummaryBand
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
            lease.status !== 'DRAFT' && (
              <div className={styles.acts}>
                <Button size="sm" href={`${leaseHref}/ledger?record=1`} scroll={false}>
                  Record payment
                </Button>
                <AddCharge
                  leases={[
                    { id: lease.id, label: leaseName(lease), active: lease.status === 'ACTIVE' },
                  ]}
                />
              </div>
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

        <section className="card" aria-labelledby="charge-ledger">
          <div className="card-header">
            <h2 id="charge-ledger">Charge ledger</h2>
            <WayTo page={leaseHref}>
              <a href={leaseHref}>
                Lease workspace <span aria-hidden="true">→</span>
              </a>
            </WayTo>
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
              <Dots
                items={[
                  'Term to date',
                  `${formatMoney(ledger.chargedCents)} charged`,
                  `${formatMoney(ledger.paidCents)} paid`,
                ]}
              />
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

        {extras.length > 0 && (
          <MonthlyCharges
            leaseId={lease.id}
            rentCents={rentToday(schedule, now).rentCents}
            extras={extras}
          />
        )}

        {settings && <LeaseSettings {...settings} today={now.toISOString().slice(0, 10)} />}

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
            />
          ) : (
            <p className={styles.muted}>Reminders are available once the lease is active.</p>
          )}
        </section>
      </div>
    </>
  );
}
