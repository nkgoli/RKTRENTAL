/**
 * Recorded ("actual") returns for one property over an explicit period. Pure: works on
 * integer cents and UTC dates, never touches the database and never reads the clock.
 *
 * Unlike {@link computeReturns} in ./core, nothing here assumes a value. There is no default
 * debt service, no 3% appreciation, no projected or listed rent and no zero standing in for
 * an empty expense history. Every amount is an {@link ActualAmount} whose `status` keeps
 * recorded, explicitly zero and unavailable observations distinct, with coverage and
 * provenance. Loan payments are those of the mortgages a manager entered for the property.
 * Scheduled, estimated and annualized figures live only under `scheduled` and
 * `estimates`, each labelled with its basis, and never feed the `actual` metrics.
 *
 * Accounting basis: cash receipts. Income is SUCCEEDED Payment rows dated (paidAt) inside
 * the period. Payment rows carry no classification, so each receipt is classified by what
 * the ledger settles with it (ledger/core settle: rent first, then deposits, then fees).
 * Only a receipt applied entirely to RENT charges is confirmed rent.
 * Receipts spanning kinds are `mixed`; receipts with no charge to settle are `unapplied`.
 * Neither is ever labelled rent. Deposits are liabilities and are not income. What comes in
 * besides what tenants owe, such as laundry money, is what was entered as other income.
 */

import { isLeaseRent, settle, type ChargeKindName } from '@/lib/ledger/core';
import type { PaidLoans } from '@/lib/mortgages/core';
import { cashInvestedCents, type Cents } from './core';

export const ACTUAL_RETURNS_VERSION = 5;
export const ACTUAL_CURRENCY = 'USD';

/** Assumptions that the actual result never contains; shown so the UI can say so. */
export const EXCLUDED_ASSUMPTIONS = [
  'appreciation',
  'projectedRent',
  'listedOrMarketRent',
  'vacancyAllowance',
  'assumedDebtService',
  'inferredZeroExpenses',
] as const;

// ------------------------------------------------------------------------------------- period

/** Half-open UTC day range [start, endExclusive). */
export type ActualPeriod = {
  /** Inclusive first day, YYYY-MM-DD (UTC). */
  from: string;
  /** Inclusive last day, YYYY-MM-DD (UTC). */
  to: string;
  start: Date;
  endExclusive: Date;
  days: number;
  /** Whole calendar months when the range starts on a 1st and ends on a month end; else null. */
  wholeMonths: number | null;
};

const DAY_MS = 86_400_000;
const MAX_PERIOD_DAYS = 366 * 50;

const isoDay = (date: Date) => date.toISOString().slice(0, 10);
const monthIndex = (date: Date) => date.getUTCFullYear() * 12 + date.getUTCMonth();

function parseDay(value: unknown): Date | null {
  if (typeof value !== 'string') return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return isoDay(date) === value ? date : null;
}

export type PeriodError = { path: 'from' | 'to'; message: string };

/** Validates inclusive YYYY-MM-DD bounds into a period. Never clamps or reorders silently. */
export function actualPeriod(
  from: unknown,
  to: unknown,
): { ok: true; period: ActualPeriod } | { ok: false; issues: PeriodError[] } {
  const start = parseDay(from);
  const last = parseDay(to);
  const issues: PeriodError[] = [];
  if (!start) issues.push({ path: 'from', message: 'Enter a valid start date (YYYY-MM-DD).' });
  if (!last) issues.push({ path: 'to', message: 'Enter a valid end date (YYYY-MM-DD).' });
  if (start && last && last < start)
    issues.push({ path: 'to', message: 'The end date must be on or after the start date.' });
  if (issues.length || !start || !last) return { ok: false, issues };
  const endExclusive = new Date(last.getTime() + DAY_MS);
  const days = Math.round((endExclusive.getTime() - start.getTime()) / DAY_MS);
  if (days > MAX_PERIOD_DAYS)
    return { ok: false, issues: [{ path: 'to', message: 'The period cannot exceed 50 years.' }] };
  const aligned = start.getUTCDate() === 1 && endExclusive.getUTCDate() === 1;
  return {
    ok: true,
    period: {
      from: isoDay(start),
      to: isoDay(last),
      start,
      endExclusive,
      days,
      wholeMonths: aligned ? monthIndex(endExclusive) - monthIndex(start) : null,
    },
  };
}

/** The same window as a returns-screen period ({ start, end } half-open month range). */
export function actualPeriodFromRange(range: { start: Date; end: Date }): ActualPeriod {
  const result = actualPeriod(isoDay(range.start), isoDay(new Date(range.end.getTime() - DAY_MS)));
  if (!result.ok) throw new Error(result.issues.map((i) => i.message).join(' '));
  return result.period;
}

const inPeriod = (date: Date, period: Pick<ActualPeriod, 'start' | 'endExclusive'>) =>
  date.getTime() >= period.start.getTime() && date.getTime() < period.endExclusive.getTime();

// ------------------------------------------------------------------------------------- inputs

export type ActualCharge = {
  id: string;
  leaseId: string;
  kind: ChargeKindName;
  amountCents: Cents;
  dueDate: Date;
  description?: string | null;
};

/** SUCCEEDED payments only. paidAt null means settled but undated (never in a period). */
export type ActualPayment = {
  id: string;
  leaseId: string;
  amountCents: Cents;
  paidAt: Date | null;
  createdAt: Date;
};

export type ActualExpense = {
  category: string;
  /** Sum of the rows of this category in the period. */
  amountCents: Cents;
  count: number;
  firstOn: Date;
  lastOn: Date;
};

/** Other income of one kind in the period. */
export type EnteredIncome = { category: string; amountCents: Cents; count: number };

export type ActualReturnsInput = {
  property: {
    id: string;
    name: string;
    purchasePriceCents: Cents | null;
    downPaymentCents: Cents | null;
    loanAmountCents: Cents | null;
  };
  /** What fell due on its mortgages in the period; null when none is entered. */
  loans: PaidLoans | null;
  period: ActualPeriod;
  /** Clock reading supplied by the caller: days after it are not yet observable. */
  asOf: Date;
  /** Leases on the property's units that ever reached ACTIVE (status not DRAFT). */
  leases: { id: string; startDate: Date; endDate: Date }[];
  /** Every charge of those leases (allocation needs history before and after the period). */
  charges: ActualCharge[];
  /** Every SUCCEEDED payment of those leases dated before the period end, plus undated ones. */
  payments: ActualPayment[];
  /** PENDING/FAILED/REFUNDED rows dated (paidAt ?? createdAt) inside the period. */
  excludedPayments: { status: 'PENDING' | 'FAILED' | 'REFUNDED'; amountCents: Cents }[];
  /** OtherIncome rows in the period, aggregated per category. */
  enteredIncome?: EnteredIncome[];
  /** Earliest OtherIncome.receivedOn ever recorded for the property, or null. */
  earliestIncomeOn?: Date | null;
  /** Expense rows in the period, aggregated per category. */
  expenses: ActualExpense[];
  /** Distinct Expense.occurredOn days in the period: the months they fall in are evidenced. */
  expenseDays: Date[];
  /** Earliest Expense.occurredOn ever recorded for the property, or null. */
  earliestExpenseOn: Date | null;
  /** Spent on improvements in the period: money put into the property, in none of the expenses. */
  improvementsCents?: Cents;
};

// ------------------------------------------------------------------------------------- output

export type CoverageStatus = 'complete' | 'partial' | 'none';

/**
 * How much of the period the source's records actually evidence. `complete` needs evidence
 * for every day of the period through asOf and no unresolved records (such as undated
 * receipts); history elsewhere never fills a gap.
 */
export type Coverage = {
  status: CoverageStatus;
  /** Days of the period backed by evidence (and on or before asOf). */
  observedDays: number;
  periodDays: number;
  /** First and last evidenced day inside the period (YYYY-MM-DD); null if none. */
  recordedFrom: string | null;
  recordedTo: string | null;
  gaps: string[];
  /** Whether the source has any record at all for this property, in any period. */
  hasHistory: boolean;
};

export type SourceRef = {
  source: 'payment' | 'charge' | 'expense' | 'property' | 'lease' | 'mortgage';
  /** Record IDs (capped at {@link MAX_SOURCE_IDS}); `idsTruncated` says when more exist. */
  ids: string[];
  idsTruncated: boolean;
  count: number;
  note: string;
};

/**
 * One observation. `recorded`: records exist and sum to `cents` (which may be negative or
 * zero only when rows say so). `zero`: the source covers the period and explicitly shows
 * nothing (for example rent charged but nothing collected); `cents` is 0. `unavailable`: no
 * supporting record; `cents` is null and must never be shown or used as 0.
 */
export type ActualAmount = {
  status: 'recorded' | 'zero' | 'unavailable';
  cents: Cents | null;
  basis: 'recorded';
  coverage: Coverage;
  sources: SourceRef[];
  reason?: string;
};

export type ReceiptClass = 'rent' | 'otherIncome' | 'deposit' | 'mixed' | 'unapplied';

export type ClassifiedReceipt = {
  paymentId: string;
  leaseId: string;
  paidAt: string;
  amountCents: Cents;
  classification: ReceiptClass;
  /** How the ledger rule applied this receipt, in cents per charge kind. */
  appliedCents: Record<ChargeKindName | 'UNAPPLIED', Cents>;
};

export type DerivedMetric = {
  status: 'derived' | 'partial' | 'unavailable';
  /** Cents for amounts, a fraction for ratios (0.053 = 5.3%); null when unavailable. */
  value: number | null;
  unit: 'cents' | 'ratio';
  /** Inputs that are absent (value null) or incomplete (status partial). */
  missing: string[];
};

export type Estimate = DerivedMetric & {
  basis: 'annualized';
  note: string;
};

export type ActualReturns = {
  version: typeof ACTUAL_RETURNS_VERSION;
  currency: typeof ACTUAL_CURRENCY;
  unit: 'cents';
  accountingBasis: 'cash';
  propertyId: string;
  propertyName: string;
  period: { from: string; to: string; days: number; wholeMonths: number | null };
  asOf: string;
  excludedAssumptions: readonly string[];
  income: {
    /** Receipts applied entirely to RENT charges. */
    confirmedRent: ActualAmount;
    /** Receipts applied entirely to LATE_FEE / OTHER charges. */
    otherIncome: ActualAmount;
    /** Entered by hand, like laundry money. None entered means that there was none. */
    entered: { cents: Cents; byCategory: { category: string; cents: Cents; count: number }[] };
    /** Receipts spanning charge kinds. Not rent; `allocatedRentCents` is informational. */
    mixedReceipts: ActualAmount & { allocatedRentCents: Cents };
    /** Receipts with no charge to settle (credit/prepayment before charges exist). */
    unappliedReceipts: ActualAmount;
    /** Security deposits received: a liability, never income. */
    securityDeposits: ActualAmount;
    /** Every SUCCEEDED receipt in the period, whatever its classification. */
    totalReceipts: ActualAmount;
    receipts: ClassifiedReceipt[];
    excluded: {
      pendingCents: Cents;
      failedCount: number;
      refundedCents: Cents;
      undatedCount: number;
    };
  };
  expenses: {
    total: ActualAmount;
    byCategory: { category: string; cents: Cents; count: number }[];
  };
  debtService: {
    /** Unavailable without a mortgage, unless a loan amount of 0 says that there is no loan. */
    actual: ActualAmount;
    /** Whether there is a loan at all; null when nobody said. */
    financed: boolean | null;
  };
  /** Paid, but not against what the property earns. None recorded means that there was none. */
  improvementsCents: Cents;
  /** Period actuals derived only from the observations above. */
  actual: {
    operatingIncome: DerivedMetric;
    noi: DerivedMetric;
    cashFlow: DerivedMetric;
    expenseRatio: DerivedMetric;
    /** Period NOI ÷ purchase price (not annualized). */
    periodCapRate: DerivedMetric;
    /** Period cash flow ÷ cash invested (not annualized). */
    periodCashOnCash: DerivedMetric;
  };
  /** Billed or scheduled amounts: what was due, not what happened. */
  scheduled: {
    billedRent: ActualAmount;
  };
  /** Actuals scaled to a year. */
  estimates: {
    annualizedNoi: Estimate;
    annualizedCapRate: Estimate;
  };
  limitations: string[];
};

export const MAX_SOURCE_IDS = 500;

// ------------------------------------------------------------------------------- allocation

const emptyApplied = (): ClassifiedReceipt['appliedCents'] => ({
  RENT: 0,
  DEPOSIT: 0,
  LATE_FEE: 0,
  OTHER: 0,
  UNAPPLIED: 0,
});

/** What the ledger settled with each payment, by kind of charge, and what is left of it. */
export function allocateReceipts(
  charges: ActualCharge[],
  payments: ActualPayment[],
  asOf?: Date,
): Map<string, ClassifiedReceipt['appliedCents']> {
  const out = new Map(
    payments.map(({ id, amountCents }) => [id, { ...emptyApplied(), UNAPPLIED: amountCents }]),
  );
  const chargesOf = Map.groupBy(charges, ({ leaseId }) => leaseId);
  for (const [leaseId, paid] of Map.groupBy(payments, (payment) => payment.leaseId)) {
    const received = paid.map((payment) => ({ ...payment, status: 'SUCCEEDED' as const }));
    for (const [{ kind }, parts] of settle(chargesOf.get(leaseId) ?? [], received, asOf))
      for (const { payment, cents } of parts) {
        const applied = out.get(payment.id)!;
        applied[kind] += cents;
        applied.UNAPPLIED -= cents;
      }
  }
  return out;
}

export function classifyReceipt(applied: ClassifiedReceipt['appliedCents']): ReceiptClass {
  const parts = (Object.keys(applied) as (keyof typeof applied)[]).filter((k) => applied[k] > 0);
  if (parts.length === 0) return 'unapplied';
  if (parts.length > 1) return 'mixed';
  switch (parts[0]) {
    case 'RENT':
      return 'rent';
    case 'DEPOSIT':
      return 'deposit';
    case 'UNAPPLIED':
      return 'unapplied';
    default:
      return 'otherIncome';
  }
}

// ---------------------------------------------------------------------------------- coverage

/** Half-open UTC day interval [start, end). */
type Span = { start: number; end: number };

const MAX_GAP_RANGES = 3;

/** Merges overlapping or touching spans and clips them to [min, max). */
function mergeSpans(spans: Span[], min: number, max: number): Span[] {
  const clipped = spans
    .map((s) => ({ start: Math.max(s.start, min), end: Math.min(s.end, max) }))
    .filter((s) => s.end > s.start)
    .sort((a, b) => a.start - b.start);
  const out: Span[] = [];
  for (const span of clipped) {
    const last = out.at(-1);
    if (last && span.start <= last.end) last.end = Math.max(last.end, span.end);
    else out.push({ ...span });
  }
  return out;
}

const spanLabel = (s: Span) =>
  s.end - s.start === DAY_MS
    ? isoDay(new Date(s.start))
    : `${isoDay(new Date(s.start))} – ${isoDay(new Date(s.end - DAY_MS))}`;

/**
 * Coverage from explicit evidence spans only. A day counts as observed when a span supporting
 * the source covers it and it is on or before asOf. Earliest-record-to-today is never assumed:
 * days between evidence spans are reported as gaps, and `notes` (for example undated receipts)
 * keep a fully spanned period from being labelled complete.
 */
function coverage(
  period: ActualPeriod,
  asOf: Date,
  evidence: Span[],
  hasHistory: boolean,
  whenNone: string,
  gapNote: string,
  notes: string[] = [],
): Coverage {
  const asOfEnd = Date.UTC(asOf.getUTCFullYear(), asOf.getUTCMonth(), asOf.getUTCDate() + 1);
  const start = period.start.getTime();
  const observable = Math.min(period.endExclusive.getTime(), asOfEnd);
  const covered = mergeSpans(evidence, start, observable);
  const observedDays = covered.reduce((s, c) => s + Math.round((c.end - c.start) / DAY_MS), 0);
  const holes: Span[] = [];
  let cursor = start;
  for (const c of covered) {
    if (c.start > cursor) holes.push({ start: cursor, end: c.start });
    cursor = c.end;
  }
  if (observable > cursor) holes.push({ start: cursor, end: observable });
  const gaps: string[] = [];
  if (observedDays === 0) gaps.push(whenNone);
  else if (holes.length) {
    const shown = holes.slice(0, MAX_GAP_RANGES).map(spanLabel).join(', ');
    const more = holes.length > MAX_GAP_RANGES ? ` and ${holes.length - MAX_GAP_RANGES} more` : '';
    gaps.push(`${gapNote} ${shown}${more}.`);
  }
  if (asOfEnd < period.endExclusive.getTime())
    gaps.push(`The period continues after the as-of date ${isoDay(asOf)}.`);
  gaps.push(...notes);
  const status: CoverageStatus =
    observedDays === 0
      ? 'none'
      : observedDays === period.days && notes.length === 0
        ? 'complete'
        : 'partial';
  return {
    status,
    observedDays,
    periodDays: period.days,
    recordedFrom: covered.length ? isoDay(new Date(covered[0].start)) : null,
    recordedTo: covered.length ? isoDay(new Date(covered.at(-1)!.end - DAY_MS)) : null,
    gaps,
    hasHistory,
  };
}

const monthStart = (date: Date) => Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
const nextMonthStart = (date: Date) => Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);

function sourceRef(source: SourceRef['source'], ids: string[], note: string): SourceRef {
  return {
    source,
    ids: ids.slice(0, MAX_SOURCE_IDS),
    idsTruncated: ids.length > MAX_SOURCE_IDS,
    count: ids.length,
    note,
  };
}

/**
 * Recorded when rows exist (an observed total, whatever the coverage), zero only when the
 * evidence covers the whole period with none, else unavailable. Partial evidence without
 * rows is never turned into $0: the unevidenced days could hold anything.
 */
function observed(
  cents: Cents,
  rows: number,
  cov: Coverage,
  sources: SourceRef[],
  zeroAllowed: boolean,
  unavailableReason: string,
): ActualAmount {
  if (rows > 0)
    return {
      status: cents === 0 ? 'zero' : 'recorded',
      cents,
      basis: 'recorded',
      coverage: cov,
      sources,
    };
  if (zeroAllowed && cov.status === 'complete')
    return { status: 'zero', cents: 0, basis: 'recorded', coverage: cov, sources };
  return {
    status: 'unavailable',
    cents: null,
    basis: 'recorded',
    coverage: cov,
    sources,
    reason:
      cov.status === 'partial'
        ? `None recorded in the ${cov.observedDays} evidenced of ${cov.periodDays} days; the other days are unverified, so this is not $0.`
        : unavailableReason,
  };
}

// ---------------------------------------------------------------------------------- metrics

const metric = (
  value: number | null,
  unit: DerivedMetric['unit'],
  missing: string[],
  partial: string[] = [],
): DerivedMetric =>
  value === null || missing.length
    ? { status: 'unavailable', value: null, unit, missing: [...missing, ...partial] }
    : { status: partial.length ? 'partial' : 'derived', value, unit, missing: partial };

const usable = (a: ActualAmount) => a.status !== 'unavailable';

function incompleteness(label: string, a: ActualAmount): string[] {
  return a.status !== 'unavailable' && a.coverage.status !== 'complete'
    ? [`${label} coverage is ${a.coverage.status}`]
    : [];
}

/**
 * From when on the period says something about a year: the month of the first income or cost, or its
 * start when there were any before. A deposit is neither.
 */
function recordedSince(
  { period, payments, earliestExpenseOn, earliestIncomeOn = null }: ActualReturnsInput,
  allocations: ReturnType<typeof allocateReceipts>,
): Date {
  let first =
    earliestExpenseOn && earliestIncomeOn && earliestIncomeOn < earliestExpenseOn
      ? earliestIncomeOn
      : (earliestExpenseOn ?? earliestIncomeOn);
  for (const { id, paidAt } of payments)
    if (paidAt && (!first || paidAt < first) && classifyReceipt(allocations.get(id)!) !== 'deposit')
      first = paidAt;
  const month = first && new Date(monthStart(first));
  return month && inPeriod(month, period) ? month : period.start;
}

/** The largest first. */
const byAmount = (rows: { category: string; amountCents: Cents; count: number }[]) =>
  rows
    .map(({ category, amountCents, count }) => ({ category, cents: amountCents, count }))
    .sort((a, b) => b.cents - a.cents || a.category.localeCompare(b.category));

/** Builds the actual-returns contract from scoped, already-loaded rows. */
export function computeActualReturns(input: ActualReturnsInput): ActualReturns {
  const { period, asOf, property } = input;
  const allocations = allocateReceipts(input.charges, input.payments, asOf);

  const receipts: ClassifiedReceipt[] = input.payments
    .filter((p): p is ActualPayment & { paidAt: Date } => !!p.paidAt && inPeriod(p.paidAt, period))
    .sort((a, b) => a.paidAt.getTime() - b.paidAt.getTime() || a.id.localeCompare(b.id))
    .map((p) => {
      const appliedCents = allocations.get(p.id) ?? { ...emptyApplied(), UNAPPLIED: p.amountCents };
      return {
        paymentId: p.id,
        leaseId: p.leaseId,
        paidAt: p.paidAt.toISOString(),
        amountCents: p.amountCents,
        classification: classifyReceipt(appliedCents),
        appliedCents,
      };
    });

  // The ledger evidences a day only inside a recorded lease term whose month carries that
  // lease's RENT charge: then rent was billed through RocketRental and collections against
  // it are expected here. Days outside every lease term (vacancy cannot be told apart from
  // an unrecorded tenancy) and lease months without a rent charge stay unverified.
  const rentMonths = new Set(
    input.charges.filter(isLeaseRent).map((c) => `${c.leaseId}:${monthStart(c.dueDate)}`),
  );
  const ledgerEvidence: Span[] = [];
  for (const lease of input.leases) {
    const termEnd = lease.endDate.getTime() + DAY_MS;
    for (
      let month = monthStart(lease.startDate);
      month < Math.min(termEnd, period.endExclusive.getTime());
      month = nextMonthStart(new Date(month))
    ) {
      const monthEnd = nextMonthStart(new Date(month));
      if (monthEnd <= period.start.getTime() || !rentMonths.has(`${lease.id}:${month}`)) continue;
      ledgerEvidence.push({
        start: Math.max(month, lease.startDate.getTime()),
        end: Math.min(monthEnd, termEnd),
      });
    }
  }
  // A settled receipt without a paid date on a lease running in the period may belong to it.
  const periodLeases = new Set(
    input.leases
      .filter(
        (l) =>
          l.startDate.getTime() < period.endExclusive.getTime() &&
          l.endDate.getTime() + DAY_MS > period.start.getTime(),
      )
      .map((l) => l.id),
  );
  const undatedInPeriod = input.payments.filter((p) => !p.paidAt && periodLeases.has(p.leaseId));
  const ledgerCoverage = coverage(
    period,
    asOf,
    ledgerEvidence,
    input.leases.length + input.charges.length + input.payments.length > 0,
    input.leases.length
      ? 'No lease term with a recorded rent charge covers this period.'
      : 'No lease, charge or payment is recorded for this property.',
    'Not evidenced by a lease term with a rent charge:',
    undatedInPeriod.length
      ? [
          `${undatedInPeriod.length} settled payment(s) on leases active in this period have no paid date and may belong to it.`,
        ]
      : [],
  );

  const byClass = (cls: ReceiptClass) => receipts.filter((r) => r.classification === cls);
  const amountOf = (cls: ReceiptClass, note: string, zeroAllowed = true) => {
    const rows = byClass(cls);
    return observed(
      rows.reduce((s, r) => s + r.amountCents, 0),
      rows.length,
      ledgerCoverage,
      [
        sourceRef(
          'payment',
          rows.map((r) => r.paymentId),
          note,
        ),
      ],
      zeroAllowed,
      'No lease ledger covers this period.',
    );
  };

  const confirmedRentBase = amountOf(
    'rent',
    'SUCCEEDED payments applied entirely to RENT charges by the ledger rule.',
  );
  const mixedRows = byClass('mixed');
  const mixedReceipts = {
    ...amountOf(
      'mixed',
      'SUCCEEDED payments the ledger rule spread across charge kinds or credit.',
    ),
    allocatedRentCents: mixedRows.reduce((s, r) => s + r.appliedCents.RENT, 0),
  };
  const unappliedReceipts = amountOf(
    'unapplied',
    'SUCCEEDED payments with no outstanding charge to settle.',
  );
  const otherIncome = amountOf(
    'otherIncome',
    'SUCCEEDED payments applied entirely to LATE_FEE / OTHER charges.',
  );
  const entered = byAmount(input.enteredIncome ?? []);
  const enteredCents = entered.reduce((sum, { cents }) => sum + cents, 0);
  const securityDeposits = amountOf(
    'deposit',
    'SUCCEEDED payments applied entirely to DEPOSIT charges (liability).',
  );
  const totalReceipts = observed(
    receipts.reduce((s, r) => s + r.amountCents, 0),
    receipts.length,
    ledgerCoverage,
    [
      sourceRef(
        'payment',
        receipts.map((r) => r.paymentId),
        'All SUCCEEDED payments dated in the period.',
      ),
    ],
    true,
    'No lease ledger covers this period.',
  );

  // Rent is only complete when every receipt in the period could be classified.
  const unclassified = mixedRows.length + byClass('unapplied').length;
  const confirmedRent: ActualAmount =
    confirmedRentBase.status !== 'unavailable' && unclassified > 0
      ? {
          ...confirmedRentBase,
          coverage: {
            ...confirmedRentBase.coverage,
            status: 'partial',
            gaps: [
              ...confirmedRentBase.coverage.gaps,
              `${unclassified} receipt(s) could not be classified as rent (mixed or unapplied).`,
            ],
          },
        }
      : confirmedRentBase;

  const excluded = {
    pendingCents: input.excludedPayments
      .filter((p) => p.status === 'PENDING')
      .reduce((s, p) => s + p.amountCents, 0),
    failedCount: input.excludedPayments.filter((p) => p.status === 'FAILED').length,
    refundedCents: input.excludedPayments
      .filter((p) => p.status === 'REFUNDED')
      .reduce((s, p) => s + p.amountCents, 0),
    undatedCount: input.payments.filter((p) => !p.paidAt).length,
  };

  // Expenses: absence of rows is never a zero; rows summing to zero would be. Expense entry is
  // manual, so only months with at least one recorded expense count as evidenced.
  const expenseMonths = new Set(input.expenseDays.map(monthStart));
  const expenseCoverage = coverage(
    period,
    asOf,
    [...expenseMonths].map((start) => ({ start, end: nextMonthStart(new Date(start)) })),
    input.earliestExpenseOn !== null,
    input.earliestExpenseOn === null
      ? 'No expense has ever been recorded for this property.'
      : 'No expense is recorded in this period.',
    'No expense recorded in',
  );
  const expenseRows = input.expenses.reduce((s, e) => s + e.count, 0);
  const expenseTotal = observed(
    input.expenses.reduce((s, e) => s + e.amountCents, 0),
    expenseRows,
    expenseCoverage,
    [
      {
        source: 'expense',
        ids: [],
        idsTruncated: false,
        count: expenseRows,
        note: 'Expense rows with occurredOn in the period, summed per category in SQL.',
      },
    ],
    false,
    input.earliestExpenseOn === null
      ? 'No expense has ever been recorded for this property.'
      : 'No expense is recorded in this period; absence of records is not a zero.',
  );

  // Debt: the payments of the mortgages that were entered. Without one, an explicit loan amount of
  // zero is the only recorded statement that there is no debt service.
  const noLoan = property.loanAmountCents === 0;
  const { loans } = input;
  const debtActual: ActualAmount = loans
    ? observed(
        loans.payments.reduce((sum, cents) => sum + cents, 0),
        loans.payments.length,
        coverage(
          period,
          asOf,
          [{ start: loans.since.getTime(), end: period.endExclusive.getTime() }],
          true,
          'The records of this property begin later.',
          'Not counted before the records of this property begin:',
        ),
        [
          {
            source: 'mortgage',
            ids: [],
            idsTruncated: false,
            count: loans.payments.length,
            note: 'Monthly payments of the mortgages entered for the property.',
          },
        ],
        true,
        'The records of this property begin later.',
      )
    : noLoan
      ? {
          status: 'zero',
          cents: 0,
          basis: 'recorded',
          coverage: {
            status: 'complete',
            observedDays: period.days,
            periodDays: period.days,
            recordedFrom: null,
            recordedTo: null,
            gaps: [],
            hasHistory: true,
          },
          sources: [
            sourceRef(
              'property',
              [property.id],
              'Property.loanAmount is explicitly 0: no financing recorded.',
            ),
          ],
        }
      : {
          status: 'unavailable',
          cents: null,
          basis: 'recorded',
          coverage: {
            status: 'none',
            observedDays: 0,
            periodDays: period.days,
            recordedFrom: null,
            recordedTo: null,
            gaps: ['No mortgage is entered for this property.'],
            hasHistory: false,
          },
          sources: [sourceRef('property', [property.id], 'Property.loanAmount.')],
          reason: 'No mortgage is entered for this property.',
        };

  const billedRows = input.charges.filter((c) => c.kind === 'RENT' && inPeriod(c.dueDate, period));
  const billedRent = observed(
    billedRows.reduce((s, c) => s + c.amountCents, 0),
    billedRows.length,
    ledgerCoverage,
    [
      sourceRef(
        'charge',
        billedRows.map((c) => c.id),
        'RENT charges due in the period (what was billed, not collected).',
      ),
    ],
    true,
    'No lease ledger covers this period.',
  );

  // ------------------------------------------------------------------- derived actuals
  const incomeMissing = [...(usable(confirmedRent) ? [] : ['confirmedRent'])];
  const incomePartial = [
    ...incompleteness('Rent', confirmedRent),
    ...(mixedReceipts.cents ? ['mixed receipts are excluded from income until classified'] : []),
    ...(unappliedReceipts.cents
      ? ['unapplied receipts are excluded from income until classified']
      : []),
  ];
  const operatingIncomeCents = usable(confirmedRent)
    ? (confirmedRent.cents ?? 0) + (otherIncome.cents ?? 0) + enteredCents
    : null;
  const operatingIncome = metric(operatingIncomeCents, 'cents', incomeMissing, incomePartial);

  const expenseMissing = usable(expenseTotal) ? [] : ['expenses'];
  const expensePartial = incompleteness('Expense', expenseTotal);
  const noiCents =
    operatingIncomeCents !== null && usable(expenseTotal)
      ? operatingIncomeCents - (expenseTotal.cents ?? 0)
      : null;
  const noi = metric(
    noiCents,
    'cents',
    [...incomeMissing, ...expenseMissing],
    [...incomePartial, ...expensePartial],
  );

  const debtMissing = usable(debtActual) ? [] : ['actualDebtService'];
  const improvementsCents = input.improvementsCents ?? 0;
  const cashFlowCents =
    noiCents !== null && usable(debtActual)
      ? noiCents - (debtActual.cents ?? 0) - improvementsCents
      : null;
  const cashFlow = metric(
    cashFlowCents,
    'cents',
    [...(noi.status === 'unavailable' ? noi.missing : []), ...debtMissing],
    [
      ...(noi.status === 'partial' ? noi.missing : []),
      ...incompleteness('Loan payment', debtActual),
    ],
  );

  const price =
    property.purchasePriceCents && property.purchasePriceCents > 0
      ? property.purchasePriceCents
      : null;
  const invested = cashInvestedCents({
    ...property,
    mortgaged: property.loanAmountCents === null || !!loans,
  });

  const ratioOf = (
    base: DerivedMetric,
    denominator: number | null,
    denominatorName: string,
  ): DerivedMetric => {
    const missing = [
      ...(base.status === 'unavailable' ? base.missing : []),
      ...(denominator ? [] : [denominatorName]),
    ];
    return metric(
      base.value !== null && denominator ? base.value / denominator : null,
      'ratio',
      missing,
      base.status === 'partial' ? base.missing : [],
    );
  };

  const expenseRatio =
    operatingIncomeCents && operatingIncomeCents > 0 && usable(expenseTotal)
      ? metric(
          (expenseTotal.cents ?? 0) / operatingIncomeCents,
          'ratio',
          [],
          [...incomePartial, ...expensePartial],
        )
      : metric(null, 'ratio', [
          ...expenseMissing,
          ...(operatingIncomeCents === null ? incomeMissing : ['positive operating income']),
        ]);

  // ------------------------------------------------------------------------- estimates
  const since = recordedSince(input, allocations);
  const [year, length, unit] =
    period.wholeMonths != null
      ? [12, monthIndex(period.endExclusive) - monthIndex(since), 'months']
      : [365, Math.round((period.endExclusive.getTime() - since.getTime()) / DAY_MS), 'days'];
  const annualizedNoi: Estimate = {
    ...metric(
      noiCents !== null ? Math.round((noiCents * year) / length) : null,
      'cents',
      noi.status === 'unavailable' ? noi.missing : [],
      noi.status === 'partial' ? noi.missing : [],
    ),
    basis: 'annualized',
    note: `Period NOI × ${year} ÷ ${length} ${unit}${since > period.start ? ' since the first income or cost' : ''}; seasonality is not adjusted.`,
  };
  const annualizedCapRate: Estimate = {
    ...ratioOf(annualizedNoi, price, 'purchasePrice'),
    basis: 'annualized',
    note: 'Annualized NOI ÷ recorded purchase price.',
  };

  const limitations = [
    'Cash basis: income is dated by Payment.paidAt or OtherIncome.receivedOn, and expenses by Expense.occurredOn (UTC days).',
    'Payments carry no category; rent is inferred only by the ledger settlement rule and only for receipts applied wholly to RENT charges.',
    'Other income and expenses are manually entered; categories and completeness are not verified against bank records.',
    'Loan payments are the monthly payments of the mortgages entered for the property, on the days they were due.',
    'Improvements count in cash flow and not in NOI; owner contributions are not recorded; appreciation is never included.',
  ];
  if (excluded.undatedCount)
    limitations.push(
      `${excluded.undatedCount} settled payment(s) have no paid date and are in no period.`,
    );

  return {
    version: ACTUAL_RETURNS_VERSION,
    currency: ACTUAL_CURRENCY,
    unit: 'cents',
    accountingBasis: 'cash',
    propertyId: property.id,
    propertyName: property.name,
    period: {
      from: period.from,
      to: period.to,
      days: period.days,
      wholeMonths: period.wholeMonths,
    },
    asOf: asOf.toISOString(),
    excludedAssumptions: EXCLUDED_ASSUMPTIONS,
    income: {
      confirmedRent,
      otherIncome,
      entered: { cents: enteredCents, byCategory: entered },
      mixedReceipts,
      unappliedReceipts,
      securityDeposits,
      totalReceipts,
      receipts,
      excluded,
    },
    expenses: {
      total: expenseTotal,
      byCategory: byAmount(input.expenses),
    },
    debtService: {
      actual: debtActual,
      financed:
        !!loans || (property.loanAmountCents === null ? null : property.loanAmountCents > 0),
    },
    improvementsCents,
    actual: {
      operatingIncome,
      noi,
      cashFlow,
      expenseRatio,
      periodCapRate: ratioOf(noi, price, 'purchasePrice'),
      periodCashOnCash: ratioOf(cashFlow, invested, 'cashInvested'),
    },
    scheduled: { billedRent },
    estimates: { annualizedNoi, annualizedCapRate },
    limitations,
  };
}
