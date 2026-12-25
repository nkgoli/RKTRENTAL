import { dateFormat } from '@/lib/date-format';
import { dollars } from '@/lib/homes/look';
import type { Cents } from '@/lib/ledger/core';
import { formatRate, rateNote, type ReturnsMetrics } from '@/lib/returns/core';
import { isYear, lastOf, type Money, type Span } from './books';

const at = (month: string) => new Date(`${month}-01T00:00:00.000Z`);
const long = dateFormat({ month: 'long', year: 'numeric' });
const short = dateFormat({ month: 'short', year: 'numeric' });

/** "December 2026", or "2026" */
export const spanName = (span: Span) => (isYear(span) ? span : long(at(span)));
/** "Dec 2026", or "2026" */
export const spanBrief = (span: Span) => (isYear(span) ? span : short(at(span)));
/**
 * The months a return is made of: "Last 12 months", "2025", "5 months to Oct 2026", "Oct 2026". Or that
 * they are estimated.
 */
export function returnSpan(
  rates: Pick<ReturnsMetrics, 'capRate' | 'rateMonths' | 'estimated'>,
  span: Span,
  money: Pick<Money, 'month'>,
): string | undefined {
  if (rates.estimated !== 'none') return rateNote(rates);
  const { rateMonths: months } = rates;
  const last = lastOf(span, money);
  if (months === 1) return spanBrief(last);
  if (last === money.month) return `Last ${months} months`;
  return isYear(span) && months === 12 ? span : `${months} months to ${spanBrief(last)}`;
}

/** Whole dollars, with a real minus sign: "−$1,250" */
export const signed = (cents: Cents) => dollars(cents).replace('-', '−');
/** "7.1%", or "≈7.1%" for an estimate */
export const percent = (rate: number | null, rates: Pick<ReturnsMetrics, 'estimated'>) =>
  formatRate(rate, rates).replace('-', '−');
/** What is taken away: "−$1,250", but "$0" when there is nothing. */
export const taken = (cents: Cents) => signed(-cents || 0);
