/**
 * Actual-versus-projected comparison for the combined Returns & ROI workspace. Pure and
 * browser-safe: it pairs the recorded actual-returns contract (`@/lib/returns/actual`,
 * integer cents) with an ROI projection's Year-1 figures (dollars, annual) over the same
 * period and whole-property scope. Nothing is filled in: an unavailable actual stays
 * unavailable, a partial actual is never differenced, and the projection is always labelled
 * as a projection.
 */

import { addExpenseHref } from '@/lib/expenses/core';
import { mortgagesHref } from '@/lib/mortgages/core';
import type { ActualAmount, ActualReturns, DerivedMetric } from '@/lib/returns/actual';
import {
  PERIOD_KEYS,
  periodKeyFrom,
  resolvePeriod,
  type PeriodKey,
  type ResolvedPeriod,
} from '@/lib/returns/period';

// ------------------------------------------------------------------------------------ period

/** Range chips offered next to the projection. "All" needs a server-side earliest date. */
export const ACTUAL_PERIOD_KEYS = PERIOD_KEYS.filter((key) => key !== 'ALL');
export const DEFAULT_ACTUAL_PERIOD: PeriodKey = '12M';

/** The period as it lives in the URL: `period`, plus inclusive YYYY-MM `from`/`to` for CUSTOM. */
export type PeriodChoice = { key: PeriodKey; from?: string; to?: string };

export function periodChoiceFrom(
  params: {
    get(name: string): string | null;
  } | null,
): PeriodChoice {
  const key = periodKeyFrom(params?.get('period'));
  if (key === 'ALL') return { key: DEFAULT_ACTUAL_PERIOD };
  if (key !== 'CUSTOM') return { key };
  const from = params?.get('from') ?? undefined;
  const to = params?.get('to') ?? undefined;
  return from && to ? { key, from, to } : { key: DEFAULT_ACTUAL_PERIOD };
}

/** URL params for a period; empty for the default so plain property links stay unchanged. */
export function periodChoiceParams(choice: PeriodChoice): Record<string, string> {
  if (choice.key === DEFAULT_ACTUAL_PERIOD) return {};
  if (choice.key !== 'CUSTOM') return { period: choice.key };
  return { period: 'CUSTOM', from: choice.from ?? '', to: choice.to ?? '' };
}

const DAY_MS = 86_400_000;
const isoDay = (date: Date) => date.toISOString().slice(0, 10);

export type ActualWindow = {
  period: ResolvedPeriod;
  /** Inclusive first day (UTC). */
  from: string;
  /** Inclusive last day (UTC): the period's last day, or today when the period runs on. */
  to: string;
  /** True when the window stops at today rather than the end of the current month. */
  throughToday: boolean;
  label: string;
};

const dayLabel = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });

/**
 * The inclusive day range to request. Rolling windows end with the current month; days after
 * today cannot be observed yet, so the range stops today instead of reporting them as gaps.
 */
export function actualWindow(choice: PeriodChoice, now: Date): ActualWindow {
  const period = resolvePeriod(choice.key, now, { from: choice.from, to: choice.to });
  const from = isoDay(period.start);
  const lastDay = isoDay(new Date(period.end.getTime() - DAY_MS));
  const today = isoDay(now);
  const throughToday = lastDay > today;
  const to = throughToday ? today : lastDay;
  return {
    period,
    from,
    to,
    throughToday,
    label: `${dayLabel(from)} – ${dayLabel(to)}`,
  };
}

// -------------------------------------------------------------------------------- comparison

/** Year-1 projection figures from the ROI engine, in dollars per year. */
export type ProjectionYear = {
  effectiveGrossIncome: number;
  totalOperatingExpenses: number;
  noi: number;
  annualDebtService: number;
  /** Set aside for improvements. */
  capitalReserve: number;
  annualCashFlow: number;
};

export type ActualCell = {
  status: 'recorded' | 'zero' | 'partial' | 'unavailable';
  cents: number | null;
  /** Why the value is unavailable or partial; empty when complete. */
  notes: string[];
};

export type ProjectedCell = { status: 'projected' | 'unavailable'; cents: number | null };

export type ComparisonRow = {
  key: 'income' | 'expenses' | 'noi' | 'debtService' | 'improvements' | 'cashFlow';
  label: string;
  actual: ActualCell;
  projected: ProjectedCell;
  /** Actual − projected, only when both are complete; otherwise null with the reason. */
  difference: { cents: number | null; reason: string | null };
  /** Positive differences are good for income-like rows and bad for cost rows. */
  costLike: boolean;
};

export type Comparison = {
  rows: ComparisonRow[];
  /** Fraction of a year the projection was scaled by. */
  scale: number;
  scaleLabel: string;
  projectionAvailable: boolean;
};

const readable: Record<string, string> = {
  confirmedRent: 'no confirmed rent is recorded',
  expenses: 'no expenses are recorded',
  actualDebtService: 'loan payments are not known',
  purchasePrice: 'purchase price is missing',
  cashInvested: 'cash invested is unknown',
};
const explain = (items: string[]) => items.map((m) => readable[m] ?? m);

function fromAmount(amount: ActualAmount): ActualCell {
  if (amount.status === 'unavailable')
    return { status: 'unavailable', cents: null, notes: amount.reason ? [amount.reason] : [] };
  if (amount.coverage.status !== 'complete')
    return { status: 'partial', cents: amount.cents, notes: amount.coverage.gaps };
  return { status: amount.status, cents: amount.cents, notes: [] };
}

function fromMetric(metric: DerivedMetric): ActualCell {
  if (metric.status === 'unavailable')
    return { status: 'unavailable', cents: null, notes: explain(metric.missing) };
  if (metric.status === 'partial')
    return { status: 'partial', cents: metric.value, notes: explain(metric.missing) };
  return { status: metric.value === 0 ? 'zero' : 'recorded', cents: metric.value, notes: [] };
}

/** The contract's own proration rule: whole months ÷ 12, otherwise days ÷ 365. */
export function periodScale(period: ActualReturns['period']): number {
  return period.wholeMonths != null ? period.wholeMonths / 12 : period.days / 365;
}

export function compareActualToProjection(
  actual: ActualReturns,
  projection: ProjectionYear | null,
): Comparison {
  const scale = periodScale(actual.period);
  const scaleLabel =
    actual.period.wholeMonths != null
      ? `${actual.period.wholeMonths} of 12 months`
      : `${actual.period.days} of 365 days`;
  const projected = (dollars: number | undefined): ProjectedCell =>
    projection && dollars != null && Number.isFinite(dollars)
      ? { status: 'projected', cents: Math.round(dollars * 100 * scale) }
      : { status: 'unavailable', cents: null };
  const row = (
    key: ComparisonRow['key'],
    label: string,
    cell: ActualCell,
    plan: ProjectedCell,
    costLike = false,
  ): ComparisonRow => {
    const complete = cell.status === 'recorded' || cell.status === 'zero';
    const difference =
      complete && plan.cents != null && cell.cents != null
        ? { cents: cell.cents - plan.cents, reason: null }
        : {
            cents: null,
            reason:
              cell.status === 'unavailable'
                ? 'Actual not recorded'
                : cell.status === 'partial'
                  ? 'Actual is partial'
                  : 'No projection yet',
          };
    return { key, label, actual: cell, projected: plan, difference, costLike };
  };
  const improvements = row(
    'improvements',
    'Improvements',
    {
      status: actual.improvementsCents ? 'recorded' : 'zero',
      cents: actual.improvementsCents,
      notes: [],
    },
    projected(projection?.capitalReserve),
    true,
  );
  return {
    scale,
    scaleLabel,
    projectionAvailable: !!projection,
    rows: [
      row(
        'income',
        'Operating income',
        fromMetric(actual.actual.operatingIncome),
        projected(projection?.effectiveGrossIncome),
      ),
      row(
        'expenses',
        'Operating expenses',
        fromAmount(actual.expenses.total),
        projected(projection?.totalOperatingExpenses),
        true,
      ),
      row('noi', 'Net operating income', fromMetric(actual.actual.noi), projected(projection?.noi)),
      row(
        'debtService',
        'Debt service',
        fromAmount(actual.debtService.actual),
        projected(projection?.annualDebtService),
        true,
      ),
      // Most of the time there are none, and nobody expects any.
      ...(improvements.actual.cents || improvements.projected.cents ? [improvements] : []),
      row(
        'cashFlow',
        'Cash flow',
        fromMetric(actual.actual.cashFlow),
        projected(projection?.annualCashFlow),
      ),
    ],
  };
}

// ------------------------------------------------------------------------------ needed inputs

export type NeededInput = {
  id: string;
  text: string;
  /** Where the manager can supply it; absent for the in-page assumptions. */
  href?: string;
  action?: 'assumptions';
  linkLabel: string;
};

/** Actionable steps that would complete the comparison. Nothing here is assumed or filled. */
export function neededInputs(
  propertyId: string,
  actual: ActualReturns | null,
  missingAssumptions: number,
): NeededInput[] {
  const out: NeededInput[] = [];
  const base = `/properties/${encodeURIComponent(propertyId)}`;
  if (missingAssumptions > 0)
    out.push({
      id: 'assumptions',
      text: `Complete ${missingAssumptions} ROI assumption${missingAssumptions === 1 ? '' : 's'} to see the projection.`,
      action: 'assumptions',
      linkLabel: 'Review assumptions',
    });
  if (!actual) return out;
  const rent = actual.income.confirmedRent;
  const unclassified = actual.income.receipts.filter(
    (r) => r.classification === 'mixed' || r.classification === 'unapplied',
  ).length;
  const days = (c: ActualAmount['coverage']) => `${c.observedDays} of ${c.periodDays} days`;
  if (rent.status === 'unavailable')
    out.push(
      !rent.coverage.hasHistory
        ? {
            id: 'rent',
            text: 'No rent is recorded for this property.',
            href: `${base}/leases`,
            linkLabel: 'Add a lease',
          }
        : rent.coverage.status === 'none'
          ? {
              id: 'rent',
              text: 'No rent charge covers this period, so rent is unavailable, not $0.',
              href: `${base}/leases`,
              linkLabel: 'Review leases',
            }
          : {
              id: 'rent',
              text: `Rent records cover only ${days(rent.coverage)}, with no receipts, so rent is unavailable, not $0.`,
              href: `${base}/payments`,
              linkLabel: 'Record rent payments',
            },
    );
  else if (unclassified > 0)
    out.push({
      id: 'unclassified',
      text: `${unclassified} ${unclassified === 1 ? 'receipt is' : 'receipts are'} not matched to a rent charge.`,
      href: `${base}/payments`,
      linkLabel: 'Review payments',
    });
  else if (rent.coverage.status !== 'complete')
    out.push({
      id: 'rent-window',
      text: `Rent records cover ${days(rent.coverage)} of this period.`,
      href: actual.income.excluded.undatedCount ? `${base}/payments` : `${base}/leases`,
      linkLabel: actual.income.excluded.undatedCount ? 'Review payments' : 'Review leases',
    });
  const expenses = actual.expenses.total;
  const addExpense = addExpenseHref(propertyId);
  if (expenses.status === 'unavailable')
    out.push({
      id: 'expenses',
      text: !expenses.coverage.hasHistory
        ? 'No expenses are recorded for this property.'
        : 'No expenses are recorded in this period.',
      href: addExpense,
      linkLabel: 'Add expense',
    });
  else if (expenses.coverage.status !== 'complete')
    out.push({
      id: 'expense-window',
      text: `Expenses cover ${days(expenses.coverage)}; other months are unverified, not $0.`,
      href: addExpense,
      linkLabel: 'Add expense',
    });
  const { actual: debt, financed } = actual.debtService;
  if (debt.status === 'unavailable' && !debt.coverage.hasHistory)
    out.push({
      id: 'mortgage',
      text: 'No mortgage is entered, so actual cash flow is unavailable.',
      href: mortgagesHref(propertyId, true),
      linkLabel: 'Add mortgage',
    });
  if (financed === null)
    out.push({
      id: 'financing',
      text: 'Bought without a loan? Enter 0 as the loan amount.',
      href: `${base}/edit`,
      linkLabel: 'Edit property',
    });
  if (actual.actual.periodCapRate.missing.includes('purchasePrice'))
    out.push({
      id: 'price',
      text: 'Purchase price is missing, so the actual cap rate is unavailable.',
      href: `${base}/edit`,
      linkLabel: 'Edit property',
    });
  return out;
}

// ----------------------------------------------------------------------------------- export

export type ComparisonExportMeta = {
  propertyId: string;
  propertyName: string;
  /** The displayed window label, for example "Nov 1, 2025 – Oct 20, 2026". */
  windowLabel: string;
  /** Where the projection column comes from, for example "Saved ready analysis, revision 3". */
  projectionBasis: string;
};

const csvCell = (value: string) => {
  const numeric = /^-?\d+(\.\d+)?%?$/.test(value);
  const safe = !numeric && /^[\s\u0000-\u001f]*[=+\-@]/u.test(value) ? `'${value}` : value;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
/** Signed money stays numeric for spreadsheets; only text cells are formula-guarded. */
const csvMoney = (cents: number | null) => (cents == null ? '' : (cents / 100).toFixed(2));

/**
 * The visible actual-versus-projected comparison as CSV. Built from the same contract and
 * comparison the screen renders, so property, exact day range, statuses and amounts
 * reconcile cell for cell. Unavailable values are blank with their status, never 0; the
 * projection, schedules and estimates are labelled and kept out of the actual column.
 */
export function comparisonCsv(
  actual: ActualReturns,
  comparison: Comparison,
  meta: ComparisonExportMeta,
): string {
  const lines: string[][] = [
    ['Property', meta.propertyName],
    ['Property ID', meta.propertyId],
    ['Scope', 'Whole property'],
    ['Period from', actual.period.from],
    ['Period to (inclusive)', actual.period.to],
    ['Displayed period', meta.windowLabel],
    ['As of', actual.asOf],
    ['Currency', actual.currency],
    [
      'Actual basis',
      'Recorded cash: settled payments by paid date, other income and expenses by date',
    ],
    ['Projected basis', `${meta.projectionBasis}; Year-1 rate × ${comparison.scaleLabel}`],
    [],
    [
      'Line',
      'Actual status',
      'Actual (recorded)',
      'Projected status',
      'Projected (ROI assumptions)',
      'Difference',
      'Notes',
    ],
    ...comparison.rows.map((row) => [
      row.label,
      row.actual.status,
      csvMoney(row.actual.cents),
      row.projected.status,
      csvMoney(row.projected.cents),
      csvMoney(row.difference.cents),
      [...row.actual.notes, ...(row.difference.reason ? [row.difference.reason] : [])].join(' | '),
    ]),
    [],
    ['Coverage', 'Status', 'Evidenced days', 'Period days', 'Notes'],
    ...(
      [
        ['Rent records', actual.income.confirmedRent.coverage],
        ['Expense records', actual.expenses.total.coverage],
      ] as const
    ).map(([label, c]) => [
      label,
      c.status,
      String(c.observedDays),
      String(c.periodDays),
      c.gaps.join(' | '),
    ]),
    [],
    ['Scheduled and estimated (not actual)', 'Status', 'Amount', 'Basis', 'Notes'],
    [
      'Rent billed (scheduled)',
      actual.scheduled.billedRent.status,
      csvMoney(actual.scheduled.billedRent.cents),
      'scheduled',
      actual.scheduled.billedRent.reason ?? '',
    ],
    [
      'NOI annualized from actuals (estimate)',
      actual.estimates.annualizedNoi.status,
      csvMoney(actual.estimates.annualizedNoi.value),
      actual.estimates.annualizedNoi.basis,
      [actual.estimates.annualizedNoi.note, ...actual.estimates.annualizedNoi.missing].join(' | '),
    ],
    [
      'Actual cap rate for the period',
      actual.actual.periodCapRate.status,
      actual.actual.periodCapRate.value == null
        ? ''
        : `${(actual.actual.periodCapRate.value * 100).toFixed(2)}%`,
      'recorded',
      actual.actual.periodCapRate.missing.join(' | '),
    ],
  ];
  return `${lines.map((cells) => cells.map(csvCell).join(',')).join('\n')}\n`;
}

/** File name with the property and exact inclusive days, safe for every platform. */
export function comparisonFileName(actual: ActualReturns): string {
  const slug =
    actual.propertyName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40) || 'property';
  return `actual-vs-projected-${slug}-${actual.period.from}-to-${actual.period.to}.csv`;
}
