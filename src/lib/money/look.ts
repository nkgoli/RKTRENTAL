import { dateFormat } from '@/lib/date-format';
import { dollars } from '@/lib/homes/look';
import type { Cents } from '@/lib/ledger/core';
import { formatPercent } from '@/lib/returns/core';
import { isYear, type Span } from './books';

const at = (month: string) => new Date(`${month}-01T00:00:00.000Z`);
const long = dateFormat({ month: 'long', year: 'numeric' });
const short = dateFormat({ month: 'short', year: 'numeric' });

/** "December 2026", or "2026" */
export const spanName = (span: Span) => (isYear(span) ? span : long(at(span)));
/** "Dec 2026", or "2026" */
export const spanBrief = (span: Span) => (isYear(span) ? span : short(at(span)));

/** Whole dollars, with a real minus sign: "−$1,250" */
export const signed = (cents: Cents) => dollars(cents).replace('-', '−');
export const percent = (rate: number | null) => formatPercent(rate).replace('-', '−');
/** What is taken away: "−$1,250", but "$0" when there is nothing. */
export const taken = (cents: Cents) => signed(-cents || 0);
