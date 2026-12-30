import { fullDay } from '@/lib/homes/look';
import { signed } from '@/lib/money/look';
import type { Amount, Standing, Worth } from './core';
import type { ValueRow } from './service';

/** All that is known of what a property is worth, and how it stands at the end of a period. */
export type WorthView = Worth<ValueRow> & { values: ValueRow[]; standing: Standing };

/** What a value can come from. Anything else can be typed as well. */
export const SOURCES = [
  'Appraisal',
  'Own estimate',
  'Online estimate',
  'Broker’s opinion',
  'Tax assessment',
];

/** How it reads: "Dec 1, 2026" and "Appraisal", or "Purchase price" and "Mar 14, 2022". */
export function amountText({ on, value }: Amount<ValueRow>) {
  return value
    ? { title: fullDay(value.on), about: value.source }
    : { title: 'Purchase price', about: on && fullDay(on) };
}

/** What it gained since it was bought: "+$420,000 since" */
export function gainText({ cents }: Amount, now: number | null): string | null {
  if (now === null || now === cents) return null;
  return `${now > cents ? '+' : ''}${signed(now - cents)} since`;
}
