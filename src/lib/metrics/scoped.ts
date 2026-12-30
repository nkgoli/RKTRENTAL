import { isOperating, type ExpenseCategoryValue } from '@/lib/expenses/core';
import type { Cents } from '@/lib/ledger/core';
import { computeReturns, type Purchase, type ReturnsMetrics } from '@/lib/returns/core';
import {
  bucketLabel,
  bucketSeries,
  monthBucket,
  monthsIn,
  yearlyTotals,
  type ResolvedPeriod,
  type SeriesPoint,
  type YearlyPoint,
} from '@/lib/returns/period';
import {
  byKind,
  ratesOver,
  rowsOf,
  type Ahead,
  type ByMonth,
  type Costs,
  type Returning,
} from '@/lib/returns/year';

export type ScopedUnitInput = {
  id: string;
  number: string;
  status: string;
  monthlyRentCents: number;
  listedRentCents: number | null;
  /** What its leases bring in this month and the eleven after it. */
  rentAhead?: ByMonth;
  /** Every cost that is for it alone, and what there is of those that come back. */
  costs?: Costs;
  returning?: Returning;
};

/** A payment, or the sum of a unit's payments for one month (paidAt = any day in it). */
export type ScopedPaymentInput = {
  unitId: string;
  amountCents: number;
  paidAt: Date;
};

/** An expense, or the sum of one category's expenses for one month. */
export type ScopedExpenseInput = {
  /** The home it is for. Without one it is for the whole property. */
  unitId?: string | null;
  category: string;
  label: string;
  amountCents: number;
  occurredOn: Date;
};

export type ScopedReturnsInput = {
  property: Purchase & {
    /** What was paid on its loans, by month (YYYY-MM). */
    loans: ByMonth | undefined;
    /** The month of its first rent or cost. */
    first: string | undefined;
    /**
     * Where that is less than a year ago: what is known of the next months, and every cost. The
     * homes have for themselves what is for one of them alone.
     */
    ahead?: Ahead;
    costs?: Costs;
  };
  units: ScopedUnitInput[];
  payments: ScopedPaymentInput[];
  expenses: ScopedExpenseInput[];
  period: ResolvedPeriod;
  unitId?: string;
};

export type ScopedReturns = {
  unitId: string | null;
  unitNumber: string | null;
  metrics: ReturnsMetrics;
  /** One point per month, or per quarter when the range is longer than two years. */
  monthly: SeriesPoint[];
  yearly: YearlyPoint[];
  /** What was spent, by category. Of a home, only what was for that home alone. */
  expenseBreakdown: { category: string; label: string; amountCents: number }[];
  /** Of a home: its share of what it cost to run the whole property. */
  sharedCents: number;
  dueCents: number;
  collectedCents: number;
  occupancy: number;
  occupiedUnits: number;
  totalUnits: number;
  period: ResolvedPeriod;
};

/** Axis labels for the chart rows; years are added once the chart spans more than a year. */
export function returnsMonthLabels(rows: { month: string }[]): string[] {
  const withYear = new Set(rows.map(({ month }) => month.slice(0, 4))).size > 1;
  return rows.map(({ month }) => bucketLabel(month, withYear));
}

function unitWeight(unit: ScopedUnitInput): number {
  return Math.max(0, unit.monthlyRentCents || unit.listedRentCents || 0);
}

function allocationShare(unit: ScopedUnitInput, units: ScopedUnitInput[]): number {
  const weights = units.map(unitWeight);
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  if (total > 0) return unitWeight(unit) / total;
  return units.length ? 1 / units.length : 0;
}

/**
 * Produces a property or unit returns view from the same cent-based return
 * calculations used by the portfolio screen. Of the costs for the whole property
 * and of its debt, a unit receives its share by scheduled/listed rent (or an
 * equal share when none is available). What was for one unit counts there alone.
 */
export function computeScopedReturns(input: ScopedReturnsInput): ScopedReturns {
  const liveUnits = input.units.filter((unit) => unit.status !== 'ARCHIVED');
  const selected = input.unitId ? input.units.find((unit) => unit.id === input.unitId) : undefined;
  if (input.unitId && !selected) throw new Error('Unit is not part of this property');

  const scopedUnits = selected ? [selected] : liveUnits;
  const includedIds = new Set(scopedUnits.map((unit) => unit.id));
  const expenseShares = new Map(
    liveUnits.map((unit) => [unit.id, allocationShare(unit, liveUnits)] as const),
  );
  const shareOfProperty = selected ? (expenseShares.get(selected.id) ?? 0) : 1;
  const payments = input.payments.filter((payment) => includedIds.has(payment.unitId));
  const incomeCents = payments.reduce((sum, payment) => sum + payment.amountCents, 0);
  const dueCents = scopedUnits.reduce(
    (sum, unit) => sum + unit.monthlyRentCents * input.period.months,
    0,
  );

  const shareOf = (cents: Cents) => Math.round(cents * shareOfProperty);
  const own = input.expenses.filter(({ unitId }) => !selected || unitId === selected.id);
  const shared = selected ? input.expenses.filter(({ unitId }) => !unitId) : [];
  const spent = (expenses: ScopedExpenseInput[], operating: boolean) =>
    expenses.reduce(
      (sum, { category, amountCents }) =>
        sum + (isOperating(category) === operating ? amountCents : 0),
      0,
    );
  const sharedCents = shareOf(spent(shared, true));
  const share = (cents: number | null | undefined) => (cents == null ? null : shareOf(cents));

  const monthlyIncome = new Map<string, number>();
  for (const payment of payments) {
    const month = monthBucket(payment.paidAt);
    monthlyIncome.set(month, (monthlyIncome.get(month) ?? 0) + payment.amountCents);
  }

  const { first, loans, costs, ahead } = input.property;
  type Kept = { costs?: Costs; returning?: Returning };
  /** Some of the costs as far as they count here. */
  const counted = (of: (kept: Kept) => Costs | undefined) =>
    byKind([
      ...rowsOf(of({ costs, returning: ahead?.returning }), shareOfProperty),
      ...(selected ? [selected] : input.units).flatMap((unit) => rowsOf(of(unit))),
    ]);
  const { periodMonths, debtServiceCents, recorded, year } = ratesOver(monthsIn(input.period), {
    first,
    rent: Object.fromEntries(monthlyIncome),
    costs: counted((kept) => kept.costs),
    loans,
    ahead: ahead && {
      ...ahead,
      rent: selected ? (selected.rentAhead ?? {}) : ahead.rent,
      costs: Object.fromEntries(
        Object.entries(ahead.costs).map(([kind, cents]) => [kind, cents * shareOfProperty]),
      ) as Partial<Record<ExpenseCategoryValue, Cents>>,
      returning: {
        entered: counted((kept) => kept.returning?.entered),
        due: counted((kept) => kept.returning?.due),
      },
    },
  });

  const expenseBreakdown = new Map<string, { label: string; amountCents: number }>();
  const monthlyExpenses = new Map<string, number>();
  for (const { category, label, amountCents } of own) {
    const row = expenseBreakdown.get(category) ?? { label, amountCents: 0 };
    row.amountCents += amountCents;
    expenseBreakdown.set(category, row);
  }
  for (const [expenses, share] of [[own, 1] as const, [shared, shareOfProperty] as const])
    for (const { category, amountCents, occurredOn } of expenses) {
      if (!isOperating(category)) continue;
      const month = monthBucket(occurredOn);
      const cents = Math.round(amountCents * share);
      monthlyExpenses.set(month, (monthlyExpenses.get(month) ?? 0) + cents);
    }

  const occupiedUnits = scopedUnits.filter((unit) => unit.status === 'OCCUPIED').length;
  const totalUnits = scopedUnits.length;
  return {
    unitId: selected?.id ?? null,
    unitNumber: selected?.number ?? null,
    metrics: computeReturns({
      incomeCents,
      expensesCents: spent(own, true) + sharedCents,
      improvementsCents: spent(own, false) + shareOf(spent(shared, false)),
      debtServiceCents: shareOf(debtServiceCents),
      purchasePriceCents: share(input.property.purchasePriceCents),
      downPaymentCents: share(input.property.downPaymentCents),
      loanAmountCents: share(input.property.loanAmountCents),
      mortgaged: input.property.mortgaged,
      scheduledRentCents: dueCents,
      periodMonths,
      recorded: {
        months: recorded.months,
        debtServiceCents: shareOf(recorded.debtServiceCents),
      },
      year: year && {
        incomeCents: year.incomeCents,
        expensesCents: Math.round(year.expensesCents),
        debtServiceCents: shareOf(year.debtServiceCents),
      },
    }),
    monthly: bucketSeries(input.period, monthlyIncome, monthlyExpenses),
    yearly: yearlyTotals(monthlyIncome, monthlyExpenses, input.period),
    expenseBreakdown: [...expenseBreakdown.entries()]
      .map(([category, values]) => ({ category, ...values }))
      .sort((a, b) => b.amountCents - a.amountCents),
    sharedCents,
    dueCents,
    collectedCents: incomeCents,
    occupancy: totalUnits ? Math.round((occupiedUnits / totalUnits) * 100) : 0,
    occupiedUnits,
    totalUnits,
    period: input.period,
  };
}
