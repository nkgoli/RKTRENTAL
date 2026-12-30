import type { Standing } from '@/lib/worth/core';
import { formatPercent, type ReturnsMetrics } from './core';

const HOW_MANY = { none: 'No', some: 'Partly', all: 'Yes' };

export type ReturnsCsvRow = {
  propertyName: string;
  metrics: ReturnsMetrics;
  worth: { standing: Standing };
};

/** Nothing where nobody knows. */
function dollars(cents: number | null): string {
  return cents === null ? '' : (cents / 100).toFixed(2);
}

/** One value. What somebody typed must not be taken for a formula. */
export function cell(value: string, untrustedText = false): string {
  const safeValue =
    untrustedText && /^[\s\u0000-\u001f]*[=+\-@]/u.test(value) ? `'${value}` : value;
  return /[",\n\r]/.test(safeValue) ? `"${safeValue.replace(/"/g, '""')}"` : safeValue;
}

/**
 * Builds the owner-ready CSV export: one row per property plus a Portfolio
 * total row. ROI adds appreciation, which can be assumed, and yield uses scheduled rent; their headers
 * say so, keeping them apart from recorded results. Money is plain dollars with two places and ratios
 * are percents, so the file opens cleanly in a spreadsheet.
 */
export function buildReturnsCsv(
  rows: ReturnsCsvRow[],
  portfolio: ReturnsCsvRow | null,
  periodLabel: string,
): string {
  const header = [
    'Property',
    'Period',
    'Income',
    'Expenses',
    'NOI',
    'Loan payments',
    'Improvements',
    'Cash flow',
    'Cap rate (per year)',
    'Cash-on-cash (per year)',
    'ROI (per year, incl. appreciation)',
    'Yield (per year, scheduled rent)',
    'Expense ratio',
    'Rates estimated (less than a year of records)',
    'Appreciation assumed (3% per year)',
    'Property value',
    'Owed on loans',
    'Equity',
  ];
  const line = (row: ReturnsCsvRow) =>
    [
      cell(row.propertyName, true),
      cell(periodLabel, true),
      dollars(row.metrics.incomeCents),
      dollars(row.metrics.expensesCents),
      dollars(row.metrics.noiCents),
      dollars(row.metrics.debtServiceCents),
      dollars(row.metrics.improvementsCents),
      dollars(row.metrics.cashFlowCents),
      formatPercent(row.metrics.capRate),
      formatPercent(row.metrics.cashOnCash),
      formatPercent(row.metrics.roi),
      formatPercent(row.metrics.yieldRate),
      formatPercent(row.metrics.expenseRatio),
      HOW_MANY[row.metrics.estimated],
      HOW_MANY[row.metrics.assumed],
      dollars(row.worth.standing.valueCents),
      dollars(row.worth.standing.owedCents),
      dollars(row.worth.standing.equityCents),
    ].join(',');
  const lines = [header.map((value) => cell(value)).join(','), ...rows.map(line)];
  if (portfolio) lines.push(line(portfolio));
  return `${lines.join('\n')}\n`;
}
