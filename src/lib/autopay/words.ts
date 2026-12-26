import { formatUsd, type Cents } from '@/lib/ledger/core';
import { percent, rateFor } from '@/lib/payments/card-fee';
import type { PayMethodType } from '@/lib/tenant-pay/core';

/** What a tenant agrees to, in the same words on the page and in the email that they keep of it. */

export type Agreed = {
  daysBefore: number;
  /** Their part of a month's rent; null for all of it. */
  shareCents: Cents | null;
  /** The most it takes for a month. */
  upToCents: Cents;
  method: { type: PayMethodType; last4: string | null; funding: string | null };
  /** What a credit card costs on top, in hundredths of a percent. */
  feeRate: number;
};

/** The page on which a tenant sets it for one home. */
export const settingsPath = (unitId: string) => `/pay/autopay?home=${unitId}`;
/** An amount, unless there is none. */
export const dollars = (cents: Cents): string | undefined =>
  cents > 0 ? formatUsd(cents) : undefined;

const days = (count: number) => `${count} ${count === 1 ? 'day' : 'days'}`;

/** What they have chosen, in short: "On the due day", or "$925, 3 days early". */
export const autopayTerms = ({
  daysBefore,
  shareCents,
}: Pick<Agreed, 'daysBefore' | 'shareCents'>): string => {
  const when = daysBefore ? `${days(daysBefore)} early` : 'on the due day';
  if (shareCents !== null) return `${formatUsd(shareCents)}${daysBefore ? ',' : ''} ${when}`;
  return `${when[0].toUpperCase()}${when.slice(1)}`;
};

export function agreement(
  landlord: string,
  { daysBefore, shareCents, upToCents, method, feeRate }: Agreed,
): string {
  const what = shareCents === null ? 'your rent' : `${formatUsd(shareCents)} of the rent`;
  const from = method.type === 'card' ? 'card' : 'bank account';
  const fee = rateFor(method, feeRate);
  const limit = [
    shareCents === null && `up to ${formatUsd(upToCents)}`,
    fee > 0 && `plus a ${percent(fee)} card fee`,
  ].filter(Boolean);
  return [
    `You let ${landlord} take ${what} from your ${from}${method.last4 ? ` ••••${method.last4}` : ''} each month`,
    daysBefore ? `${days(daysBefore)} before it is due` : 'on the day it is due',
    limit.join(' '),
    'until you turn autopay off.',
  ]
    .filter(Boolean)
    .join(', ');
}
