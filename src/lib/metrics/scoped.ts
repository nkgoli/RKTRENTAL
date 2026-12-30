import { isOperating, type ExpenseCategoryValue } from '@/lib/expenses/core';
import type { IncomeCategoryValue } from '@/lib/income/core';
import type { Cents } from '@/lib/ledger/core';
import {
  computeReturns,
  type Purchase,
  type ReturnsInput,
  type ReturnsMetrics,
} from '@/lib/returns/core';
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
  type ByKind,
  type ByMonth,
  type Costs,
  type OtherIncome,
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
  /** The same of what it brings in besides its rent. */
  otherIncome?: OtherIncome;
  returningIncome?: Returning<IncomeCategoryValue>;
};

/** A payment, or the sum of a unit's payments for one month (paidAt = any day in it). */
export type ScopedPaymentInput = {
  unitId: string;
  amountCents: number;
  paidAt: Date;
};

type Entered = {
  /** The home it is for. Without one it is for the whole property. */
  unitId?: string | null;
  category: string;
  label: string;
  amountCents: number;
};
/** An expense, or the sum of one category's expenses for one month. */
export type ScopedExpenseInput = Entered & { occurredOn: Date };
/** The same for what comes in besides the rent. */
export type ScopedIncomeInput = Entered & { receivedOn: Date };

export type ScopedReturnsInput = {
  property: Purchase &
    Pick<ReturnsInput, 'valueCents' | 'yearlyGainCents'> & {
      /** What was paid on its loans, by month (YYYY-MM). */
      loans: ByMonth | undefined;
      /** The month of its first rent, other income or cost. */
      first: string | undefined;
      /**
       * Where that is less than a year ago: what is known of the next months, every cost and all the
       * other income. The homes have for themselves what is for one of them alone.
       */
      ahead?: Ahead;
      costs?: Costs;
      otherIncome?: OtherIncome;
    };
  units: ScopedUnitInput[];
  payments: ScopedPaymentInput[];
  otherIncome?: ScopedIncomeInput[];
  expenses: ScopedExpenseInput[];
  period: ResolvedPeriod;
  unitId?: string;
  /** Of a property: with the rent of its homes that are archived. */
  archived?: boolean;
};

type Breakdown = { category: string; label: string; amountCents: number }[];

export type ScopedReturns = {
  unitId: string | null;
  unitNumber: string | null;
  metrics: ReturnsMetrics;
  /** One point per month, or per quarter when the range is longer than two years. */
  monthly: SeriesPoint[];
  yearly: YearlyPoint[];
  /** What was spent, by category. Of a home, only what was for that home alone. */
  expenseBreakdown: Breakdown;
  /** Of a home: its share of what it cost to run the whole property. */
  sharedCents: number;
  /** The same for what came in besides the rent. */
  otherIncome: Breakdown;
  sharedIncomeCents: number;
  dueCents: number;
  /** The rent that was paid. */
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

const sumOf = (rows: readonly { amountCents: Cents }[]) =>
  rows.reduce((sum, { amountCents }) => sum + amountCents, 0);

/** By category, the largest first. */
function breakdownOf(rows: readonly Entered[]): Breakdown {
  const breakdown = new Map<string, Breakdown[number]>();
  for (const { category, label, amountCents } of rows) {
    const row = breakdown.get(category) ?? { category, label, amountCents: 0 };
    row.amountCents += amountCents;
    breakdown.set(category, row);
  }
  return [...breakdown.values()].sort((a, b) => b.amountCents - a.amountCents);
}

/**
 * Produces a property or unit returns view from the same cent-based return
 * calculations used by the portfolio screen. Of the costs and other income of the
 * whole property and of its debt, a unit receives its share by scheduled/listed
 * rent (or an equal share when none is available). What was for one unit counts
 * there alone.
 */
export function computeScopedReturns(input: ScopedReturnsInput): ScopedReturns {
  const liveUnits = input.units.filter((unit) => unit.status !== 'ARCHIVED');
  const selected = input.unitId ? input.units.find((unit) => unit.id === input.unitId) : undefined;
  if (input.unitId && !selected) throw new Error('Unit is not part of this property');

  const scopedUnits = selected ? [selected] : liveUnits;
  const paying = input.archived ? input.units : scopedUnits;
  const includedIds = new Set(paying.map((unit) => unit.id));
  const expenseShares = new Map(
    liveUnits.map((unit) => [unit.id, allocationShare(unit, liveUnits)] as const),
  );
  const shareOfProperty = selected ? (expenseShares.get(selected.id) ?? 0) : 1;
  const payments = input.payments.filter((payment) => includedIds.has(payment.unitId));
  const dueCents = scopedUnits.reduce(
    (sum, unit) => sum + unit.monthlyRentCents * input.period.months,
    0,
  );

  const shareOf = (cents: Cents) => Math.round(cents * shareOfProperty);
  const share = (cents: number | null | undefined) => (cents == null ? null : shareOf(cents));
  const ownOf = <Row extends Entered>(rows: Row[]) =>
    rows.filter(({ unitId }) => !selected || unitId === selected.id);
  const sharedOf = <Row extends Entered>(rows: Row[]) =>
    selected ? rows.filter(({ unitId }) => !unitId) : [];

  const own = ownOf(input.expenses);
  const shared = sharedOf(input.expenses);
  const spent = (expenses: ScopedExpenseInput[], operating: boolean) =>
    sumOf(expenses.filter(({ category }) => isOperating(category) === operating));
  const sharedCents = shareOf(spent(shared, true));
  const ownIncome = ownOf(input.otherIncome ?? []);
  const sharedIncome = sharedOf(input.otherIncome ?? []);
  const sharedIncomeCents = shareOf(sumOf(sharedIncome));
  const collectedCents = sumOf(payments);

  const byMonth = (into: Map<string, number>, day: Date, cents: Cents) => {
    const month = monthBucket(day);
    into.set(month, (into.get(month) ?? 0) + cents);
  };
  const monthlyRent = new Map<string, number>();
  for (const { paidAt, amountCents } of payments) byMonth(monthlyRent, paidAt, amountCents);
  const monthlyIncome = new Map(monthlyRent);
  for (const row of ownIncome) byMonth(monthlyIncome, row.receivedOn, row.amountCents);
  for (const row of sharedIncome) byMonth(monthlyIncome, row.receivedOn, shareOf(row.amountCents));
  const monthlyExpenses = new Map<string, number>();
  for (const row of own)
    if (isOperating(row.category)) byMonth(monthlyExpenses, row.occurredOn, row.amountCents);
  for (const row of shared)
    if (isOperating(row.category))
      byMonth(monthlyExpenses, row.occurredOn, shareOf(row.amountCents));

  const { first, loans, costs, otherIncome, ahead } = input.property;
  const here = selected ? [selected] : input.units;
  /** Some of the costs or the other income, as far as they count here. */
  const counted = <Kind extends string>(
    ofAll: ByKind<Kind> | undefined,
    ofUnit: (unit: ScopedUnitInput) => ByKind<Kind> | undefined,
  ) => byKind([...rowsOf(ofAll, shareOfProperty), ...here.flatMap((unit) => rowsOf(ofUnit(unit)))]);
  const backOf = <Kind extends string>(
    ofAll: Returning<Kind> | undefined,
    ofUnit: (unit: ScopedUnitInput) => Returning<Kind> | undefined,
  ): Returning<Kind> => ({
    entered: counted(ofAll?.entered, (unit) => ofUnit(unit)?.entered),
    due: counted(ofAll?.due, (unit) => ofUnit(unit)?.due),
  });
  const { periodMonths, debtServiceCents, recorded, year } = ratesOver(monthsIn(input.period), {
    first,
    rent: Object.fromEntries(monthlyRent),
    otherIncome: counted(otherIncome, (unit) => unit.otherIncome),
    costs: counted(costs, (unit) => unit.costs),
    loans,
    ahead: ahead && {
      ...ahead,
      rent: selected ? (selected.rentAhead ?? {}) : ahead.rent,
      costs: Object.fromEntries(
        Object.entries(ahead.costs).map(([kind, cents]) => [kind, cents * shareOfProperty]),
      ) as Partial<Record<ExpenseCategoryValue, Cents>>,
      returning: backOf(ahead.returning, (unit) => unit.returning),
      otherIncome: (ahead.otherIncome ?? 0) * shareOfProperty,
      returningIncome: backOf(ahead.returningIncome, (unit) => unit.returningIncome),
    },
  });

  const occupiedUnits = scopedUnits.filter((unit) => unit.status === 'OCCUPIED').length;
  const totalUnits = scopedUnits.length;
  return {
    unitId: selected?.id ?? null,
    unitNumber: selected?.number ?? null,
    metrics: computeReturns({
      incomeCents: collectedCents + sumOf(ownIncome) + sharedIncomeCents,
      expensesCents: spent(own, true) + sharedCents,
      improvementsCents: spent(own, false) + shareOf(spent(shared, false)),
      debtServiceCents: shareOf(debtServiceCents),
      purchasePriceCents: share(input.property.purchasePriceCents),
      valueCents: share(input.property.valueCents),
      yearlyGainCents: share(input.property.yearlyGainCents),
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
        incomeCents: Math.round(year.incomeCents),
        expensesCents: Math.round(year.expensesCents),
        debtServiceCents: shareOf(year.debtServiceCents),
      },
    }),
    monthly: bucketSeries(input.period, monthlyIncome, monthlyExpenses),
    yearly: yearlyTotals(monthlyIncome, monthlyExpenses, input.period),
    expenseBreakdown: breakdownOf(own),
    sharedCents,
    otherIncome: breakdownOf(ownIncome),
    sharedIncomeCents,
    dueCents,
    collectedCents,
    occupancy: totalUnits ? Math.round((occupiedUnits / totalUnits) * 100) : 0,
    occupiedUnits,
    totalUnits,
    period: input.period,
  };
}
