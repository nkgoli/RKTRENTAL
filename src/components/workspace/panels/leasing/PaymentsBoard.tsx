'use client';

import Link from 'next/link';
import { useState } from 'react';
import { WayTo } from '@/components/shell/WayTo';
import { Avatar, Badge, type BadgeTone } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Dots } from '@/components/ui/Dots';
import { Table } from '@/components/ui/Table';
import { AddCharge } from '@/components/payments/ChargeDialog';
import { PaymentDialog } from '@/components/payments/PaymentDialog';
import { RentLedger, RentLedgerRows } from '@/components/payments/RentLedger';
import type {
  LastPaymentView,
  LedgerRowView,
  PaymentView,
} from '@/components/payments/ledger-view';
import { formatMoney } from '@/lib/ledger/statement';
import { withUnit } from './scope';
import styles from './payments.module.css';

export type BoardRow = LedgerRowView;
export type BoardGroup = {
  leaseId: string;
  /** Period of the listed charges, e.g. "Jan 2026 – Dec 2026". */
  label: string;
  place: string;
  active: boolean;
  tenantNames: string;
  balanceCents: number;
  rows: BoardRow[];
  payments: PaymentView[];
};
export type BoardTenant = { id: string; name: string; initials: string };
export type BoardUnit = {
  unitId: string;
  leaseId: string;
  unitLabel: string;
  tenantNames: string;
  balanceCents: number;
  /** Open on the unit's ended leases; never part of balanceCents or the total. */
  endedBalanceCents: number;
  endedLeaseCount: number;
  status: 'LATE' | 'DUE' | 'CURRENT' | 'ENDED';
  nextDue: { dateLabel: string; amountCents: number } | null;
};
export type BoardSummary = { units: BoardUnit[]; totalBalanceCents: number };
/** Lease a page asked to record a payment for (e.g. from the lease page), by id. */
export type RecordTarget = { open: boolean; leaseId?: string };

const unitPill: Record<BoardUnit['status'], { tone: BadgeTone; label: string }> = {
  LATE: { tone: 'danger', label: 'Late' },
  DUE: { tone: 'neutral', label: 'Due' },
  CURRENT: { tone: 'success', label: 'Current' },
  ENDED: { tone: 'neutral', label: 'Ended' },
};

/** "Townhome 1 · Sample Tenant"; the unit is left out for a single-family lease. */
const groupHeading = (g: Pick<BoardGroup, 'place' | 'tenantNames'>) =>
  [g.place, g.tenantNames].filter(Boolean).join(' · ') || 'Whole property';
/** Heading plus term, so two terms for the same unit and tenant can be told apart. */
const leaseName = (g: Pick<BoardGroup, 'place' | 'tenantNames' | 'label'>) =>
  `${groupHeading(g)} · ${g.label}`;

export function PaymentsBoard({
  propertyId,
  unitId,
  scopeLabel,
  balanceCents,
  lastPayment = null,
  endedBalanceCents = 0,
  providerLabel,
  providerConnected,
  remindersHref,
  tenants,
  groups,
  summary,
  openRecord,
  recordLeaseId,
}: {
  propertyId: string;
  unitId?: string;
  /** What the balance covers, e.g. "Whole property · 1 active lease". */
  scopeLabel?: string;
  balanceCents: number;
  lastPayment?: LastPaymentView;
  endedBalanceCents?: number;
  providerLabel: string;
  providerConnected: boolean;
  remindersHref?: string;
  tenants: BoardTenant[];
  groups: BoardGroup[];
  /** Set for a multi-unit property without a unit scope: replaces the ledger with a per-unit table. */
  summary: BoardSummary | null;
  openRecord: boolean;
  /**
   * Lease the page was asked to record a payment for (the lease page's Record payment). It is used
   * only when it can take one in this scope; otherwise the manager must choose explicitly.
   */
  recordLeaseId?: string;
}) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const activeGroups = groups.filter((g) => g.active);
  // What is still owed on a lease that is over can be paid too.
  const payableGroups = groups.filter((g) => g.active || g.balanceCents > 0);
  // One active lease is unambiguous; with several, nothing is preselected.
  const only = (list: BoardGroup[]) => (!summary && list.length === 1 ? list[0].leaseId : '');
  const defaultLease = only(activeGroups);
  const defaultPayable = activeGroups.length ? defaultLease : only(payableGroups);
  const target = recordLeaseId ? payableGroups.find((g) => g.leaseId === recordLeaseId) : undefined;
  // A requested lease that is settled, moved or outside this scope never falls back to another one.
  const staleTarget = Boolean(openRecord && recordLeaseId && !target);
  /** What the payment form opened with; null while it is closed. */
  const [payment, setPayment] = useState<{
    leaseId: string;
    amountCents?: number;
    stale?: boolean;
  } | null>(
    openRecord && payableGroups.length
      ? { leaseId: target?.leaseId ?? (staleTarget ? '' : defaultPayable), stale: staleTarget }
      : null,
  );

  const cell = (group: BoardGroup, row: BoardRow) => `${group.leaseId}|${row.key}`;
  const picked = groups.flatMap((g) =>
    g.rows.filter((r) => selected.has(cell(g, r))).map((r) => ({ g, r })),
  );
  const pickedLeases = new Set(picked.map(({ g }) => g.leaseId));
  const pickedOwed = picked.reduce((sum, { r }) => sum + r.balanceCents, 0);
  const pickedLease = [...pickedLeases][0] ?? '';
  const canRecordSelected =
    pickedLeases.size === 1 &&
    payableGroups.some((g) => g.leaseId === pickedLease) &&
    pickedOwed > 0;

  const staleMessage = `The lease you started from owes nothing or is not in this ${unitId ? 'unit' : 'property'}.`;
  const occupied = summary?.units.filter((u) => u.status !== 'ENDED').length ?? 0;

  const actions = (
    <>
      <WayTo page="/payments/settings">
        <Button href="/payments/settings" variant="secondary" size="sm">
          Settings
        </Button>
      </WayTo>
      {remindersHref && (
        <Button href={remindersHref} variant="secondary" size="sm">
          Reminders &amp; history
        </Button>
      )}
      <AddCharge
        leases={groups.map((g) => ({ id: g.leaseId, label: leaseName(g), active: g.active }))}
        leaseId={defaultLease}
      />
      <Button
        variant="primary"
        size="sm"
        disabled={payableGroups.length === 0}
        onClick={() => setPayment({ leaseId: defaultPayable })}
      >
        Record payment
      </Button>
    </>
  );

  return (
    <>
      <RentLedger
        scope={scopeLabel ?? (unitId ? 'This unit' : 'Whole property')}
        balanceCents={balanceCents}
        lastPayment={lastPayment}
        actions={actions}
        notes={
          <div className={styles.ledgerNotes}>
            <span className={`${styles.connection} ${providerConnected ? styles.connected : ''}`}>
              {providerLabel}
            </span>
            {!summary && tenants.length > 0 && (
              <ul className={styles.tenantList} aria-label="Tenants on the active lease">
                {tenants.map((t) => (
                  <li key={t.id}>
                    <WayTo
                      page={`/tenants/${t.id}`}
                      instead={
                        <span className={styles.tenantChip}>
                          <Avatar initials={t.initials} size="sm" />
                          {t.name}
                        </span>
                      }
                    >
                      <Link href={`/tenants/${t.id}`} className={styles.tenantChip}>
                        <Avatar initials={t.initials} size="sm" />
                        {t.name}
                        <span aria-hidden="true">›</span>
                      </Link>
                    </WayTo>
                  </li>
                ))}
              </ul>
            )}
            {summary && (
              <span className={styles.note} data-testid="occupied-units">
                {occupied} occupied {occupied === 1 ? 'unit' : 'units'}
                {summary.units.length > occupied &&
                  ` · ${summary.units.length - occupied} with ended leases only`}
              </span>
            )}
            {staleTarget && payableGroups.length === 0 && (
              <p className={styles.warning} role="alert" data-testid="stale-lease">
                {staleMessage}
              </p>
            )}
            {endedBalanceCents !== 0 && (
              <p className={styles.note} data-testid="ended-balance">
                Ended leases carry {formatMoney(endedBalanceCents)}, not included in Balance due.
              </p>
            )}
          </div>
        }
      >
        {picked.length > 0 && (
          <div className={styles.bulkBar} role="status">
            <span>
              {picked.length} selected · {formatMoney(pickedOwed)} outstanding
            </span>
            <Button
              variant="primary"
              size="sm"
              disabled={!canRecordSelected}
              title={pickedLeases.size > 1 ? 'Select charges from one lease' : undefined}
              onClick={() => setPayment({ leaseId: pickedLease, amountCents: pickedOwed })}
            >
              Record payment for selected
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setSelected(new Set())}>
              Clear
            </Button>
          </div>
        )}

        {groups.length === 0 && (
          <p className={styles.empty}>
            No leases in this {unitId ? 'unit' : 'property'} yet.{' '}
            <WayTo page="/leases/new">
              <Link href="/leases/new">Create a lease</Link> to start charging rent.
            </WayTo>
          </p>
        )}
        {summary && summary.units.length > 0 && (
          <div className={styles.group} role="region" aria-label="Unit balances" tabIndex={0}>
            <Table
              mobile="cards"
              className={styles.ledger}
              aria-label="Unit balances"
              data-testid="unit-summary"
            >
              <thead>
                <tr>
                  <th scope="col">Unit</th>
                  <th scope="col">Tenant</th>
                  <th scope="col" className="num">
                    Balance due
                  </th>
                  <th scope="col">Status</th>
                  <th scope="col">Next due</th>
                  <th scope="col" aria-label="Open ledger" />
                </tr>
              </thead>
              <tbody>
                {summary.units.map((u) => {
                  const p = unitPill[u.status];
                  const href = withUnit(`/properties/${propertyId}/payments`, u.unitId);
                  return (
                    <tr key={u.unitId} className="row-link" data-status={u.status}>
                      <td data-cell="title">
                        <Link href={href} className="row-anchor">
                          {u.unitLabel}
                        </Link>
                      </td>
                      <td data-cell="meta">
                        {u.tenantNames || '—'}
                        {/* Only a unit with no active lease says whose leases these were. */}
                        {u.status === 'ENDED' && u.endedLeaseCount > 0 && (
                          <small>
                            <Dots
                              items={[
                                'Previous tenant',
                                `${u.endedLeaseCount} ended ${u.endedLeaseCount === 1 ? 'lease' : 'leases'}`,
                              ]}
                            />
                          </small>
                        )}
                      </td>
                      <td className="num" data-cell="amount">
                        {u.status === 'ENDED' ? '—' : formatMoney(u.balanceCents)}
                        {u.endedBalanceCents !== 0 && (
                          <small>
                            {formatMoney(Math.abs(u.endedBalanceCents))}
                            {u.endedBalanceCents < 0 ? ' credit' : ''} on ended{' '}
                            {u.endedLeaseCount === 1 ? 'lease' : 'leases'}
                          </small>
                        )}
                      </td>
                      <td data-cell="status">
                        <Badge tone={p.tone}>{p.label}</Badge>
                      </td>
                      <td data-cell={u.nextDue ? 'sub' : 'hide'} className={styles.next}>
                        {u.nextDue ? (
                          <>
                            {u.nextDue.dateLabel}{' '}
                            <small>{formatMoney(u.nextDue.amountCents)}</small>
                          </>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td data-cell="hide" className={styles.go}>
                        <Link
                          href={href}
                          aria-label={`Open ${u.unitLabel} Rent ledger`}
                          className={styles.chevronLink}
                        >
                          ›
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="col" colSpan={2}>
                    Total
                  </th>
                  <th scope="col" className="num">
                    {formatMoney(summary.totalBalanceCents)}
                  </th>
                  <td colSpan={3} />
                </tr>
              </tfoot>
            </Table>
          </div>
        )}
        {!summary && groups.length > 0 && (
          <RentLedgerRows
            groups={groups.map((g) => ({
              id: g.leaseId,
              heading: groupHeading(g),
              meta: `${g.label} (${g.rows.length} ${g.rows.length === 1 ? 'charge' : 'charges'})${g.active ? '' : ' · Ended'}`,
              balanceCents: g.balanceCents,
              active: g.active,
              rows: g.rows,
              payments: g.payments,
            }))}
            groupHeadings
            selection={{ selected, onChange: setSelected }}
            // Late rows open that lease's reminder review; nothing is sent without a preview.
            reminderHrefs={
              remindersHref
                ? Object.fromEntries(
                    groups.map((g) => [
                      g.leaseId,
                      `${remindersHref}${remindersHref.includes('?') ? '&' : '?'}leaseId=${encodeURIComponent(g.leaseId)}`,
                    ]),
                  )
                : undefined
            }
          />
        )}
      </RentLedger>

      {payment && (
        <PaymentDialog
          leases={payableGroups.map((g) => ({
            id: g.leaseId,
            label: leaseName(g),
            active: g.active,
            owesCents: g.balanceCents,
          }))}
          leaseId={payment.leaseId}
          amountCents={payment.amountCents}
          notice={payment.stale ? `${staleMessage} Choose the lease it is for.` : undefined}
          onClose={() => setPayment(null)}
          onSaved={() => setSelected(new Set())}
        />
      )}
    </>
  );
}
