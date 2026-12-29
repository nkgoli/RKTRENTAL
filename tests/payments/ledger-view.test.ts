import { describe, expect, it } from 'vitest';
import {
  foldSettledRows,
  monthRangeLabel,
  paidDateLabel,
  paymentPill,
  nextCharges,
  recentLedgerRows,
  STATUS_PILL,
  toLedgerRows,
  type LedgerRowView,
} from '@/components/payments/ledger-view';
import type { LedgerCharge } from '@/lib/ledger/core';
import { buildLeaseStatement } from '@/lib/ledger/statement';

const row = (key: string, status: LedgerRowView['status'], over: Partial<LedgerRowView> = {}) =>
  ({
    key,
    type: 'Rent',
    description: `${key} rent`,
    dateLabel: key,
    amountCents: 100_000,
    paidCents: status === 'PAID' ? 100_000 : 0,
    balanceCents: status === 'PAID' ? 0 : 100_000,
    status,
    derived: status === 'SCHEDULED',
    applied:
      status === 'PAID'
        ? [{ id: 'p', amountCents: 100_000, dateLabel: 'Paid day', method: 'm' }]
        : [],
    month: key,
    ...over,
  }) satisfies LedgerRowView;

describe('ledger view helpers', () => {
  it('labels late as past the grace period', () => {
    expect(STATUS_PILL.LATE.label).toBe('Late · past grace');
  });

  it('names month ranges within and across years', () => {
    expect(monthRangeLabel('2026-01', '2026-08')).toBe('January – August 2026');
    expect(monthRangeLabel('2025-12', '2026-02')).toBe('December 2025 – February 2026');
    expect(monthRangeLabel('2026-03', '2026-03')).toBe('March 2026');
  });

  it('folds the oldest paid run but keeps the newest paid charge visible', () => {
    const rows = [
      row('2026-11', 'SCHEDULED'),
      row('2026-10', 'LATE'),
      row('2026-09', 'PAID'),
      row('2026-08', 'PAID'),
      row('2026-07', 'PAID'),
      row('2026-06', 'PAID', { type: 'Security deposit' }),
    ];
    const { visible, settled } = foldSettledRows(rows);
    expect(visible.map((r) => r.key)).toEqual(['2026-11', '2026-10', '2026-09']);
    expect(settled?.rows.map((r) => r.key)).toEqual(['2026-08', '2026-07', '2026-06']);
    expect(settled?.label).toBe('June – August 2026 · 3 charges · all paid');
  });

  it('folds a returned deposit with the paid months and does not call it paid', () => {
    const { visible, settled } = foldSettledRows([
      row('2026-08', 'PAID'),
      row('2026-07', 'PAID'),
      row('2026-06', 'RETURNED', { type: 'Security deposit' }),
    ]);
    expect(visible.map((r) => r.key)).toEqual(['2026-08']);
    expect(settled?.label).toBe('June – July 2026 · 2 charges · all settled');
    expect(recentLedgerRows([row('2026-06', 'RETURNED')])).toEqual([]);
  });

  it('folds a deposit that is settled, and says what became of its money', () => {
    const settled = row('2026-06', 'SETTLED', { type: 'Security deposit', balanceCents: 0 });
    const folded = foldSettledRows([row('2026-08', 'PAID'), row('2026-07', 'PAID'), settled]);
    expect(folded.visible.map((r) => r.key)).toEqual(['2026-08']);
    expect(folded.settled?.label).toBe('June – July 2026 · 2 charges · all settled');
    expect(paidDateLabel(settled)).toBeUndefined();
    const label = (status: 'REFUNDED' | 'SUCCEEDED', ofDeposit: boolean) =>
      paymentPill({ status, ofDeposit, returned: null }).label;
    expect([label('REFUNDED', true), label('SUCCEEDED', true)]).toEqual(['Settled', 'Kept']);
    expect([label('REFUNDED', false), label('SUCCEEDED', false)]).toEqual(['Refunded', 'Received']);
  });

  it('tells a payment that came back from one that never came', () => {
    const failed = { status: 'FAILED', ofDeposit: false } as const;
    const returned = { on: null, feeCents: 0, dateLabel: null };
    expect(paymentPill({ ...failed, returned: null })).toEqual({ tone: 'danger', label: 'Failed' });
    expect(paymentPill({ ...failed, returned })).toEqual({ tone: 'danger', label: 'Returned' });
  });

  it('leaves a deposit that went back to its refund', () => {
    const d = (day: string) => new Date(`${day}T00:00:00.000Z`);
    const deposit: LedgerCharge = {
      ...{ id: 'c1', leaseId: 'L1', kind: 'DEPOSIT', amountCents: 100_000 },
      ...{ dueDate: d('2026-05-01'), description: 'setup:deposit:L1' },
    };
    const money = { leaseId: 'L1', amountCents: 100_000 };
    const row = (status: 'ACTIVE' | 'ENDED') =>
      toLedgerRows(
        buildLeaseStatement({
          lease: {
            ...{ id: 'L1', status, term: 'FIXED', nextStart: null, steps: null, extras: [] },
            ...{ startDate: d('2026-05-01'), endDate: d('2026-06-30') },
            ...{ monthlyRentCents: 0, lateFeeCents: 0, graceDays: 5 },
          },
          charges: [deposit],
          payments: [
            { ...money, id: 'p1', status: 'SUCCEEDED', paidAt: d('2026-05-01') },
            ...(status === 'ENDED'
              ? [{ ...money, id: 'p2', status: 'REFUNDED' as const, paidAt: d('2026-06-30') }]
              : []),
          ],
          asOf: d('2026-07-10'),
        }).rows,
      ).find(({ type }) => type === 'Security deposit')!;
    expect(row('ACTIVE')).toMatchObject({ status: 'PAID', edit: { id: 'c1', byHand: false } });
    expect(row('ENDED').status).toBe('RETURNED');
    expect(row('ENDED')).not.toHaveProperty('edit');
  });

  it('folds a waived charge as well, which nobody is asked for', () => {
    const waived = row('2026-07', 'WAIVED', { amountCents: 0, balanceCents: 0 });
    const { visible, settled } = foldSettledRows([
      row('2026-09', 'PAID'),
      row('2026-08', 'PAID'),
      waived,
    ]);
    expect(visible.map((r) => r.key)).toEqual(['2026-09']);
    expect(settled?.label).toBe('July – August 2026 · 2 rent charges · all settled');
    expect(paidDateLabel(waived)).toBeUndefined();
    expect(recentLedgerRows([waived])).toEqual([]);
  });

  it('never folds a single paid row or a paid row newer than an open one', () => {
    expect(
      foldSettledRows([row('2026-10', 'LATE'), row('2026-09', 'PAID'), row('2026-08', 'PAID')])
        .settled,
    ).toBeNull();
    const mixed = [row('2026-10', 'PAID'), row('2026-09', 'PAID'), row('2026-08', 'LATE')];
    expect(foldSettledRows(mixed).visible).toHaveLength(3);
  });

  it('excerpts every open charge, then the next scheduled and the last paid', () => {
    const rows = [
      row('2026-12', 'SCHEDULED'),
      row('2026-11', 'SCHEDULED'),
      row('2026-10', 'LATE'),
      row('2026-09', 'PARTIAL'),
      row('2026-08', 'PAID'),
      row('2026-07', 'PAID'),
    ];
    expect(recentLedgerRows(rows).map((r) => r.key)).toEqual([
      '2026-11',
      '2026-10',
      '2026-09',
      '2026-08',
    ]);
    const open = ['2026-10', '2026-09', '2026-08', '2026-07', '2026-06'].map((k) => row(k, 'LATE'));
    expect(recentLedgerRows(open)).toHaveLength(5);
  });

  it('takes what is due on one day together, as at a move-in', () => {
    const day = { dateLabel: 'Feb 1, 2027' };
    const rows = [
      row('2027-03', 'SCHEDULED'),
      row('fee', 'SCHEDULED', { ...day, type: 'Other' }),
      row('deposit', 'SCHEDULED', { ...day, type: 'Security deposit' }),
      row('rent', 'SCHEDULED', day),
    ];
    expect(nextCharges(rows).map((r) => r.key)).toEqual(['fee', 'deposit', 'rent']);
    expect(recentLedgerRows(rows)).toEqual(nextCharges(rows));
    // All of them or none: a part would look like the whole sum.
    const open = ['2026-10', '2026-09', '2026-08'].map((key) => row(key, 'LATE'));
    expect(recentLedgerRows([...rows, ...open])).toHaveLength(6);
    expect(recentLedgerRows([...rows, row('2026-07', 'LATE'), ...open])).toHaveLength(4);
    expect(nextCharges(open)).toEqual([]);
  });

  it('reports the paid date only for settled rows', () => {
    expect(paidDateLabel(row('a', 'PAID'))).toBe('Paid day');
    expect(paidDateLabel(row('b', 'LATE'))).toBeUndefined();
  });
});
