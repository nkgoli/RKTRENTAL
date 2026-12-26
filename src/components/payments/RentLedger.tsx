'use client';

import { useId, useState, type ReactNode } from 'react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { cx } from '@/components/ui/cx';
import { Dialog } from '@/components/ui/Dialog';
import { Dots } from '@/components/ui/Dots';
import type { PaymentEntry } from '@/lib/ledger';
import { formatMoney } from '@/lib/ledger/statement';
import { wholeDays } from '@/lib/properties/format';
import {
  foldSettledRows,
  isOver,
  paidDateLabel,
  paymentPill,
  STATUS_PILL,
  type LastPaymentView,
  type LedgerRowView,
  type PaymentView,
} from './ledger-view';
import { ChargeDialog } from './ChargeDialog';
import { PaymentDialog } from './PaymentDialog';
import { SettlePayment } from './SettlePayment';
import styles from './rent-ledger.module.css';

export type RentLedgerGroup = {
  /** Stable id; selection keys are `${id}|${row.key}`. */
  id: string;
  heading: string;
  /** Period, charge count and (for ended leases) "Ended". */
  meta: string;
  balanceCents: number;
  active: boolean;
  rows: LedgerRowView[];
  /** Payment history for the term; shown even when the term has no charges. */
  payments?: PaymentView[];
};

export type LedgerSelection = {
  selected: Set<string>;
  onChange: (next: Set<string>) => void;
};

/**
 * The Rent ledger card used by every Payments scope (lease, unit, property): title, explicit scope,
 * actions, the quiet Balance due / Last payment inset and then the body (rows or a unit table).
 */
export function RentLedger({
  scope,
  balanceCents,
  lastPayment,
  actions,
  notes,
  footer,
  children,
  headingLevel = 2,
}: {
  scope: ReactNode;
  balanceCents: number;
  lastPayment: LastPaymentView;
  actions?: ReactNode;
  notes?: ReactNode;
  /** Row under the charges, e.g. a link to the full ledger. */
  footer?: ReactNode;
  children: ReactNode;
  headingLevel?: 2 | 3;
}) {
  const titleId = useId();
  const Heading = headingLevel === 2 ? 'h2' : 'h3';
  return (
    <section className="card" aria-labelledby={titleId}>
      <header className="card-header">
        <div>
          <Heading id={titleId}>Rent ledger</Heading>
          <p className={styles.scope} data-testid="ledger-scope">
            {scope}
          </p>
        </div>
        {actions && <div className={cx('row-end', styles.actions)}>{actions}</div>}
      </header>
      <dl className={styles.facts}>
        <div>
          <dt>{balanceCents < 0 ? 'Credit on account' : 'Balance due'}</dt>
          <dd data-testid="balance">{formatMoney(Math.abs(balanceCents))}</dd>
        </div>
        <div>
          <dt>Last payment</dt>
          <dd data-testid="last-payment">
            {lastPayment ? (
              <>
                {lastPayment.dateLabel}
                <small>{formatMoney(lastPayment.amountCents)}</small>
              </>
            ) : (
              'None yet'
            )}
          </dd>
        </div>
      </dl>
      {notes}
      {children}
      {footer && <div className={styles.footer}>{footer}</div>}
    </section>
  );
}

const cell = (groupId: string, rowKey: string) => `${groupId}|${rowKey}`;

/** "Balance $12.00" or, when payments exceed charges, "Credit $12.00". */
const balanceText = (cents: number) =>
  `${cents < 0 ? 'Credit' : 'Balance'} ${formatMoney(Math.abs(cents))}`;

/**
 * Every payment on one lease term, including ones that settled no listed charge (credit), so
 * payment-only history stays visible without inventing charges.
 */
function PaymentHistory({
  group,
  open,
}: {
  group: Pick<RentLedgerGroup, 'id' | 'heading' | 'payments'>;
  open: boolean;
}) {
  const [editing, setEditing] = useState<PaymentEntry | null>(null);
  const [settling, setSettling] = useState<PaymentView | null>(null);
  const payments = group.payments ?? [];
  if (!payments.length) return null;
  return (
    <details className={styles.history} open={open || undefined}>
      <summary>
        Payment history ({payments.length} {payments.length === 1 ? 'payment' : 'payments'})
      </summary>
      <ul className={styles.historyList} aria-label={`Payments on ${group.heading}`}>
        {payments.map((p) => {
          const pill = paymentPill(p);
          const { entry } = p;
          return (
            <li key={p.id} data-status={p.status}>
              <span className={styles.main}>
                <strong>{p.reference}</strong>
                <small>
                  <Dots
                    items={[
                      p.dateLabel,
                      p.method !== p.reference && p.method,
                      p.reason,
                      p.unanswered && 'No answer from the bank',
                      p.note,
                    ]}
                  />
                </small>
              </span>
              <span className={styles.status}>
                <Badge tone={pill.tone}>{pill.label}</Badge>
              </span>
              <span className={styles.amount}>
                <strong>{formatMoney(p.amountCents)}</strong>
                {p.creditCents > 0 && <small>{formatMoney(p.creditCents)} credit</small>}
              </span>
              {entry && (
                <button
                  type="button"
                  className={styles.view}
                  aria-label={`Edit ${p.reference}, ${p.dateLabel}`}
                  onClick={() => setEditing(entry)}
                >
                  Edit
                </button>
              )}
              {p.unanswered && (
                <button
                  type="button"
                  className={styles.view}
                  aria-label={`Settle ${p.reference}, ${p.dateLabel}`}
                  onClick={() => setSettling(p)}
                >
                  Settle
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {editing && <PaymentDialog entry={editing} onClose={() => setEditing(null)} />}
      {settling && <SettlePayment payment={settling} onClose={() => setSettling(null)} />}
    </details>
  );
}

/** "January rent" says what it is for; a name that somebody typed may not. */
const saysType = ({ description, type }: LedgerRowView) =>
  description.toLowerCase().includes(type.toLowerCase());

type LedgerView = 'charges' | 'payments' | 'all';
const VIEWS: { key: LedgerView; label: string }[] = [
  { key: 'charges', label: 'Charges' },
  { key: 'payments', label: 'Payments' },
  { key: 'all', label: 'All activity' },
];

/**
 * Charge rows grouped by lease term, with details, optional selection, a Charges / Payments / All
 * activity view when payments exist, and the oldest fully paid months folded into one summary.
 */
export function RentLedgerRows({
  groups,
  groupHeadings,
  selection,
  emptyText = 'No charges due yet.',
  compact = false,
  reminderHrefs,
}: {
  groups: RentLedgerGroup[];
  groupHeadings: boolean;
  selection?: LedgerSelection;
  emptyText?: string;
  /** A short excerpt: no folding and no view switch. */
  compact?: boolean;
  /**
   * Where each group's late charges are reviewed for a reminder (never sent from here), keyed by
   * group id. A plain object so server pages can pass it to this client component.
   */
  reminderHrefs?: Record<string, string>;
}) {
  const [detail, setDetail] = useState<{ row: LedgerRowView; group: RentLedgerGroup } | null>(null);
  const [editing, setEditing] = useState<(LedgerRowView & { chargeId: string }) | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(
    () => new Set(groupHeadings ? groups.filter((g) => !g.active).map((g) => g.id) : []),
  );
  const [view, setView] = useState<LedgerView>('charges');
  const rows = groups.flatMap((g) => g.rows.map((r) => cell(g.id, r.key)));
  const hasPayments = groups.some((g) => g.payments?.length);
  if (!rows.length && !hasPayments) return <p className={styles.empty}>{emptyText}</p>;
  const toggle = (key: string, on: boolean) => {
    if (!selection) return;
    const next = new Set(selection.selected);
    if (on) next.add(key);
    else next.delete(key);
    selection.onChange(next);
  };
  const showViews = !compact && hasPayments && rows.length > 0;
  const current: LedgerView = showViews ? view : 'charges';

  const chargeRow = (group: RentLedgerGroup, row: LedgerRowView) => {
    const pill = STATUS_PILL[row.status];
    const key = cell(group.id, row.key);
    const paid = paidDateLabel(row);
    const review = row.status === 'LATE' ? reminderHrefs?.[group.id] : undefined;
    return (
      <li key={row.key} className={styles.row} data-status={row.status}>
        {selection && (
          <input
            type="checkbox"
            className={styles.check}
            aria-label={`Select ${row.description}, ${row.dateLabel}`}
            checked={selection.selected.has(key)}
            onChange={(e) => toggle(key, e.target.checked)}
          />
        )}
        <span className={styles.main}>
          <strong>{row.description}</strong>
          <small>
            <Dots
              items={[!saysType(row) && row.type, `Due ${row.dateLabel}`, paid && `Paid ${paid}`]}
            />
          </small>
        </span>
        <span className={styles.status}>
          <Badge tone={pill.tone}>{pill.label}</Badge>
          {review && (
            <a className={styles.review} href={review}>
              Review reminder <span aria-hidden="true">→</span>
            </a>
          )}
        </span>
        <span className={styles.amount}>
          <strong>{formatMoney(row.amountCents)}</strong>
          {row.balanceCents !== 0 && row.status !== 'SCHEDULED' ? (
            <small>Balance {formatMoney(row.balanceCents)}</small>
          ) : (
            row.originalCents !== undefined && <small>Was {formatMoney(row.originalCents)}</small>
          )}
        </span>
        <button
          type="button"
          className={styles.view}
          aria-label={`Details for ${row.description}, ${row.dateLabel}`}
          onClick={() => setDetail({ row, group })}
        >
          Details
        </button>
      </li>
    );
  };

  return (
    <>
      {showViews && (
        <div className={cx('segmented', styles.views)} role="group" aria-label="Ledger view">
          {VIEWS.map((v) => (
            <button
              key={v.key}
              type="button"
              aria-pressed={current === v.key}
              onClick={() => setView(v.key)}
            >
              {v.label}
              {v.key === 'charges' && <span className={styles.viewCount}> {rows.length}</span>}
            </button>
          ))}
        </div>
      )}
      {selection && rows.length > 0 && current !== 'payments' && (
        <label className={styles.selectAll}>
          <input
            type="checkbox"
            checked={rows.every((key) => selection.selected.has(key))}
            onChange={(e) => selection.onChange(new Set(e.target.checked ? rows : []))}
          />
          Select all charges
        </label>
      )}
      {groups.map((group) => {
        const closed = collapsed.has(group.id);
        const listId = `ledger-${group.id}`;
        const { visible, settled } = compact
          ? { visible: group.rows, settled: null }
          : foldSettledRows(group.rows);
        return (
          <div
            key={group.id}
            className={styles.group}
            data-active={group.active}
            data-checks={selection && current !== 'payments' ? true : undefined}
          >
            {groupHeadings && (
              <button
                type="button"
                className={styles.groupToggle}
                aria-expanded={!closed}
                aria-controls={listId}
                onClick={() =>
                  setCollapsed((cur) => {
                    const next = new Set(cur);
                    if (closed) next.delete(group.id);
                    else next.add(group.id);
                    return next;
                  })
                }
              >
                <span className={styles.chevron} data-closed={closed} aria-hidden="true" />
                <strong>{group.heading}</strong>
                <span className={styles.groupMeta}>
                  <Dots items={[group.meta, balanceText(group.balanceCents)]} />
                </span>
              </button>
            )}
            {!closed && (
              <div id={listId}>
                {current !== 'payments' &&
                  (group.rows.length === 0 ? (
                    <p className={styles.noCharges}>
                      No charges on this lease
                      {group.balanceCents < 0
                        ? ` · ${formatMoney(-group.balanceCents)} credit`
                        : ''}
                      .
                    </p>
                  ) : (
                    <>
                      <ul className={styles.rows} aria-label={group.heading}>
                        {visible.map((row) => chargeRow(group, row))}
                      </ul>
                      {settled && (
                        <details className={styles.settled}>
                          <summary>
                            <span>
                              <Dots items={settled.label} />
                            </span>
                            <small>Show each month</small>
                          </summary>
                          <ul className={styles.rows} aria-label={`${group.heading} · paid`}>
                            {settled.rows.map((row) => chargeRow(group, row))}
                          </ul>
                        </details>
                      )}
                    </>
                  ))}
                {!compact && (
                  <PaymentHistory
                    group={group}
                    open={
                      current !== 'charges' ||
                      group.rows.length === 0 ||
                      Boolean(group.payments?.some((p) => p.unanswered))
                    }
                  />
                )}
              </div>
            )}
          </div>
        );
      })}

      <Dialog
        open={Boolean(detail)}
        title={detail?.row.description ?? 'Charge details'}
        onClose={() => setDetail(null)}
        footer={
          <>
            {detail?.row.chargeId && detail.row.status !== 'RETURNED' && (
              <Button
                onClick={() => {
                  setEditing({ ...detail.row, chargeId: detail.row.chargeId! });
                  setDetail(null);
                }}
              >
                Edit
              </Button>
            )}
            <Button variant="secondary" onClick={() => setDetail(null)}>
              Done
            </Button>
          </>
        }
      >
        {detail && <ChargeDetail row={detail.row} group={detail.group} />}
      </Dialog>
      {editing && <ChargeDialog charge={editing} onClose={() => setEditing(null)} />}
    </>
  );
}

/** Charge facts, the lease it belongs to and the payments applied to it. */
function ChargeDetail({ row, group }: { row: LedgerRowView; group: RentLedgerGroup }) {
  return (
    <>
      <dl className={styles.detailFacts}>
        <div className={styles.detailLease}>
          <dt>Lease</dt>
          <dd>{wholeDays([group.heading, group.meta].filter(Boolean).join(' · '))}</dd>
        </div>
        <div>
          <dt>Type</dt>
          <dd>{row.type}</dd>
        </div>
        <div>
          <dt>Due</dt>
          <dd>{row.dateLabel}</dd>
        </div>
        <div>
          <dt>Status</dt>
          <dd>
            <Badge tone={STATUS_PILL[row.status].tone}>{STATUS_PILL[row.status].label}</Badge>
          </dd>
        </div>
        <div>
          <dt>Charge</dt>
          <dd>
            {formatMoney(row.amountCents)}
            {row.originalCents !== undefined && <small>Was {formatMoney(row.originalCents)}</small>}
          </dd>
        </div>
        {row.status !== 'SETTLED' && (
          <div>
            <dt>Paid</dt>
            <dd>{formatMoney(row.paidCents)}</dd>
          </div>
        )}
        {row.returnedCents && row.status !== 'SETTLED' ? (
          <div>
            <dt>Returned</dt>
            <dd>{formatMoney(row.returnedCents)}</dd>
          </div>
        ) : null}
        <div>
          <dt>Balance</dt>
          <dd>{formatMoney(row.balanceCents)}</dd>
        </div>
      </dl>
      {row.derived && (
        <p className={styles.note}>Scheduled from the lease; it becomes a charge when due.</p>
      )}
      {!isOver(row) && (
        <>
          <h3 className={styles.appliedTitle}>Payments applied</h3>
          {row.applied.length === 0 ? (
            <p className={styles.note}>No payments applied yet.</p>
          ) : (
            <ul className={styles.applied}>
              {row.applied.map((a, i) => (
                <li key={`${a.id}-${i}`}>
                  <span>
                    <strong>{formatMoney(a.amountCents)}</strong> on {a.dateLabel}
                  </span>
                  <small>{a.method}</small>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </>
  );
}
