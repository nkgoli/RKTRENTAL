/**
 * Pure rental-return calculations. Everything here works on integer cents and
 * plain numbers, never touches the database and never reads the clock, so every
 * result is reproducible from its inputs. Ratios are returned as fractions
 * (0.053 means 5.3%) or `null` when the denominator is missing or not positive,
 * so callers can render an em dash instead of dividing by zero.
 *
 * Formulas (all amounts are for the same chosen period; cap rate, cash-on-cash, ROI and yield are
 * then scaled to twelve months, so a month and five years give rates that can be compared; one that
 * has records for a part of the period only is scaled from that part, see {@link recordedIn}, and
 * where there are records of less than a year altogether, the rest of it is estimated, see year.ts):
 * - NOI (net operating income) = income − operating expenses. Debt service,
 *   income tax and capital expenditure are excluded, by the usual definition.
 * - Cash flow = NOI − debt service − what was spent on improvements, for the period. The yearly
 *   rates leave improvements out: a new roof is money put into the property, not the cost of a year.
 * - Cap rate = NOI ÷ property value: what somebody last entered that it is worth, or the
 *   purchase price. It prices the unlevered return of the property itself, independent of how it
 *   was financed.
 * - Cash-on-cash = cash flow ÷ cash invested (the down payment, or what the loan
 *   left to pay; when there is no financing, the full purchase price).
 * - ROI = (cash flow + appreciation) ÷ cash invested. Appreciation is what the property gained a
 *   year by the values entered for it, prorated by the period length. Where they don't tell, it
 *   is assumed to be 3% of the property value, as the returns screen says.
 * - Yield (gross yield) = scheduled rent ÷ property value, where scheduled rent
 *   is the rent that would be collected at full occupancy for the period. It
 *   sits above the cap rate because it is measured before expenses and vacancy.
 * - Expense ratio = operating expenses ÷ income.
 */

export type Cents = number;

export type Purchase = {
  purchasePriceCents?: Cents | null;
  /** YYYY-MM-DD, if somebody said. */
  boughtOn?: string | null;
  downPaymentCents?: Cents | null;
  /** What was borrowed to buy it: 0 for a cash purchase, null when nobody said. */
  loanAmountCents?: Cents | null;
  /** A mortgage is entered, so the full price was not paid in cash. */
  mortgaged?: boolean;
};

export type ReturnsInput = Purchase & {
  /** Collected income for the period (succeeded rent payments), in cents. */
  incomeCents: Cents;
  /** Operating expenses for the period, in cents. */
  expensesCents: Cents;
  /** What was spent on improvements in the period. Defaults to 0. */
  improvementsCents?: Cents;
  /** Debt service (mortgage payments) for the period, in cents. Defaults to 0. */
  debtServiceCents?: Cents;
  /** Scheduled (full-occupancy) rent for the period, in cents. */
  scheduledRentCents?: Cents | null;
  /** What it is worth, for the cap rate and the yield. Defaults to the purchase price. */
  valueCents?: Cents | null;
  /** What it gained a year. Defaults to 3% of what it is worth. */
  yearlyGainCents?: Cents | null;
  /** Period length in months: prorates the appreciation and makes the rates yearly. */
  periodMonths?: number;
  /**
   * What of the period there are records for, when that isn't all of it: how many months, and what
   * was paid on the loans in them. Every rate but the yield is made of these. See {@link recordedIn}.
   */
  recorded?: { months: number; debtServiceCents: Cents };
  /** An estimate of twelve months, to make those rates of instead. See year.ts. */
  year?: Year | null;
};

/** What comes in, what it costs and what is paid on loans in twelve months. */
export type Year = { incomeCents: Cents; expensesCents: Cents; debtServiceCents: Cents };

export type ReturnsMetrics = {
  incomeCents: Cents;
  expensesCents: Cents;
  improvementsCents: Cents;
  debtServiceCents: Cents;
  noiCents: Cents;
  cashFlowCents: Cents;
  expenseRatio: number | null;
  /** This rate and the next three are per year. */
  capRate: number | null;
  cashOnCash: number | null;
  roi: number | null;
  yieldRate: number | null;
  /** How many months the first three are made of. */
  rateMonths: number;
  /** Whether they are estimates. In a portfolio those of some properties can be. */
  estimated: 'none' | 'some' | 'all';
  valueCents: Cents | null;
  cashInvestedCents: Cents | null;
  appreciationCents: Cents;
  /** Whether that was assumed for the ROI. In a portfolio it can be for some properties. */
  assumed: 'none' | 'some' | 'all';
};

function assertCents(value: number, label: string): void {
  if (!Number.isSafeInteger(value)) throw new Error(`${label} must be a whole number of cents`);
}

function ratio(numerator: Cents, denominator: Cents | null | undefined): number | null {
  if (denominator == null || denominator <= 0) return null;
  return numerator / denominator;
}

/** Cash the owner put in. Null when it can't be told, as with a loan nobody gave the size of. */
export function cashInvestedCents({
  purchasePriceCents: price,
  downPaymentCents: down,
  loanAmountCents: loan,
  mortgaged,
}: Purchase): Cents | null {
  if (down != null && down > 0) return down;
  if (price == null || price <= 0 || (loan == null && mortgaged)) return null;
  return price > (loan ?? 0) ? price - (loan ?? 0) : null;
}

/** Net operating income: collected income minus operating expenses. */
export function computeNoi(incomeCents: Cents, expensesCents: Cents): Cents {
  assertCents(incomeCents, 'incomeCents');
  assertCents(expensesCents, 'expensesCents');
  return incomeCents - expensesCents;
}

/** Cash flow after debt service. May be negative; that is a real result. */
export function computeCashFlow(noiCents: Cents, debtServiceCents: Cents): Cents {
  assertCents(noiCents, 'noiCents');
  assertCents(debtServiceCents, 'debtServiceCents');
  return noiCents - debtServiceCents;
}

/** Cap rate = NOI / property value. Null when no positive value is known. */
export function computeCapRate(noiCents: Cents, valueCents?: Cents | null): number | null {
  return ratio(noiCents, valueCents);
}

/** Cash-on-cash = cash flow / cash invested. Null when nothing was invested. */
export function computeCashOnCash(
  cashFlowCents: Cents,
  investedCents?: Cents | null,
): number | null {
  return ratio(cashFlowCents, investedCents);
}

/**
 * ROI = (cash flow + appreciation) / cash invested. Appreciation is supplied by
 * the caller (see the 3%/yr default in {@link computeReturns}).
 */
export function computeRoi(
  cashFlowCents: Cents,
  appreciationCents: Cents,
  investedCents?: Cents | null,
): number | null {
  return ratio(cashFlowCents + appreciationCents, investedCents);
}

/** Gross yield = scheduled rent / property value. Null without a value. */
export function computeYield(
  scheduledRentCents?: Cents | null,
  valueCents?: Cents | null,
): number | null {
  if (scheduledRentCents == null) return null;
  return ratio(scheduledRentCents, valueCents);
}

/** Default appreciation: 3% of the property value per year, prorated. */
export function assumedAppreciationCents(valueCents?: Cents | null, periodMonths = 12): Cents {
  if (valueCents == null || valueCents <= 0) return 0;
  return Math.round(valueCents * 0.03 * (periodMonths / 12));
}

/**
 * The months (YYYY-MM) of a period, what was paid on loans in them, and the part that there are
 * records for: from the month of the first income or cost on. The months before say nothing about a
 * property. Counted as months without rent, they would make a new one look like a bad one.
 */
export function recordedIn(
  months: readonly string[],
  first: string | undefined,
  loans: Readonly<Record<string, Cents>> = {},
) {
  const paid = (among: readonly string[]) =>
    among.reduce((sum, month) => sum + (loans[month] ?? 0), 0);
  const since = first === undefined ? [] : months.filter((month) => month >= first);
  return {
    periodMonths: months.length,
    debtServiceCents: paid(months),
    recorded: { months: since.length, debtServiceCents: paid(since) },
  } satisfies Partial<ReturnsInput>;
}

/** Every metric for one property (or a summed portfolio) over one period. */
export function computeReturns(input: ReturnsInput): ReturnsMetrics {
  const debtServiceCents = input.debtServiceCents ?? 0;
  const improvementsCents = input.improvementsCents ?? 0;
  const periodMonths = input.periodMonths ?? 12;
  const noiCents = computeNoi(input.incomeCents, input.expensesCents);
  const cashFlowCents = computeCashFlow(noiCents, debtServiceCents) - improvementsCents;
  const { year } = input;
  const basis = year
    ? { ...year, months: 12, noiCents: computeNoi(year.incomeCents, year.expensesCents) }
    : { ...(input.recorded ?? { months: periodMonths, debtServiceCents }), noiCents };
  const basisFlowCents = computeCashFlow(basis.noiCents, basis.debtServiceCents);
  const invested = cashInvestedCents(input);
  const valueCents = input.valueCents || input.purchasePriceCents || null;
  const gained = input.yearlyGainCents ?? null;
  const appreciationCents =
    gained === null
      ? assumedAppreciationCents(valueCents, basis.months)
      : Math.round((gained * basis.months) / 12);
  const yearly = (rate: number | null, months = basis.months) =>
    rate === null || months <= 0 ? null : (rate * 12) / months;
  const capRate = yearly(computeCapRate(basis.noiCents, valueCents));
  const cashOnCash = yearly(computeCashOnCash(basisFlowCents, invested));
  const roi = yearly(computeRoi(basisFlowCents, appreciationCents, invested));
  return {
    incomeCents: input.incomeCents,
    expensesCents: input.expensesCents,
    improvementsCents,
    debtServiceCents,
    noiCents,
    cashFlowCents,
    expenseRatio: input.incomeCents > 0 ? input.expensesCents / input.incomeCents : null,
    capRate,
    cashOnCash,
    roi,
    yieldRate: yearly(computeYield(input.scheduledRentCents, valueCents), periodMonths),
    rateMonths: basis.months,
    estimated: year && (capRate ?? cashOnCash) !== null ? 'all' : 'none',
    valueCents,
    cashInvestedCents: invested,
    appreciationCents,
    assumed: gained === null && roi !== null ? 'all' : 'none',
  };
}

/** How many of them something is true of. */
function share<Of>(all: readonly Of[], is: (one: Of) => boolean): 'none' | 'some' | 'all' {
  const count = all.filter(is).length;
  return count === 0 ? 'none' : count === all.length ? 'all' : 'some';
}

/**
 * The properties of a portfolio together. A rate leaves out the properties that have none: the
 * income of one without a price would otherwise count against the price of the others, and the price
 * of one without records against the income of the others.
 */
export function portfolioReturns(properties: ReturnsMetrics[]): ReturnsMetrics {
  const sum = (pick: (of: ReturnsMetrics) => Cents | null) =>
    properties.reduce((total, property) => total + (pick(property) ?? 0), 0);
  const rate = (
    name: 'capRate' | 'cashOnCash' | 'roi' | 'yieldRate',
    base: 'valueCents' | 'cashInvestedCents',
  ) => {
    const known = properties.filter((property) => property[name] !== null);
    const parts = known.reduce((total, property) => total + property[name]! * property[base]!, 0);
    return ratio(parts, known.reduce((total, property) => total + property[base]!, 0));
  };
  const [incomeCents, expensesCents] = [sum((p) => p.incomeCents), sum((p) => p.expensesCents)];
  const rated = properties.filter(({ capRate, cashOnCash }) => (capRate ?? cashOnCash) !== null);
  const recorded = rated.filter(({ estimated }) => estimated === 'none');
  return {
    incomeCents,
    expensesCents,
    improvementsCents: sum((p) => p.improvementsCents),
    debtServiceCents: sum((p) => p.debtServiceCents),
    noiCents: sum((p) => p.noiCents),
    cashFlowCents: sum((p) => p.cashFlowCents),
    expenseRatio: ratio(expensesCents, incomeCents),
    capRate: rate('capRate', 'valueCents'),
    cashOnCash: rate('cashOnCash', 'cashInvestedCents'),
    roi: rate('roi', 'cashInvestedCents'),
    yieldRate: rate('yieldRate', 'valueCents'),
    rateMonths: Math.max(0, ...(recorded.length ? recorded : rated).map((p) => p.rateMonths)),
    estimated: share(rated, ({ estimated }) => estimated !== 'none'),
    valueCents: sum((p) => p.valueCents) || null,
    cashInvestedCents: sum((p) => p.cashInvestedCents) || null,
    appreciationCents: sum((p) => p.appreciationCents),
    assumed: share(
      properties.filter(({ roi }) => roi !== null),
      ({ assumed }) => assumed !== 'none',
    ),
  };
}

/** Formats a ratio fraction as a one-decimal percent, or an em dash for null. */
export function formatPercent(ratioValue: number | null | undefined): string {
  if (ratioValue == null || !Number.isFinite(ratioValue)) return '—';
  const text = (ratioValue * 100).toFixed(1);
  // A tiny loss rounds to zero: show 0.0%, never "-0.0%".
  return `${text === '-0.0' ? '0.0' : text}%`;
}

/** The same for a yearly rate: "≈7.1%" when some of it is estimated. */
export const formatRate = (
  rate: number | null,
  { estimated }: Pick<ReturnsMetrics, 'estimated'>,
): string => (rate !== null && estimated !== 'none' ? '≈' : '') + formatPercent(rate);

/** What has to be said next to a yearly rate, if anything. */
export function rateNote({
  capRate,
  rateMonths,
  estimated,
}: Pick<ReturnsMetrics, 'capRate' | 'rateMonths' | 'estimated'>): string | undefined {
  if (capRate === null) return undefined;
  if (estimated === 'all') return '12 months, estimated';
  if (rateMonths === 12) return estimated === 'some' ? 'Partly estimated' : undefined;
  return estimated === 'some' ? 'Per year, partly estimated' : 'Per year';
}
