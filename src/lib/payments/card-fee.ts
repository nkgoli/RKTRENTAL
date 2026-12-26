import type { Cents } from '@/lib/ledger/core';
import { listText } from '@/lib/lease-create/format';
import { stateCode, stateName } from '@/lib/lease-create/us-states';

/**
 * What a tenant pays on top of the rent when they pay by card, where the landlord has said so. The card
 * companies allow that for credit cards only, and never more than the card costs the landlord. Some
 * states allow less, or nothing. See docs/payments/stripe.md.
 */

/** 2.9% of the payment, in hundredths of a percent. That is what Stripe keeps of it, without its 30¢. */
const RATE = 290;
/** Connecticut, Maine and Massachusetts forbid it, and Oklahoma allows 2%. */
const BY_STATE = new Map([
  ['CT', 0],
  ['MA', 0],
  ['ME', 0],
  ['OK', 200],
]);

/** The most that a landlord can ask for in a state. */
export const cardFeeRate = (state: string): number => BY_STATE.get(stateCode(state) ?? '') ?? RATE;

type Method = { type: string; funding: string | null };

/** What it is for one that they pay with: nothing for a card that isn't known to be a credit card. */
export const rateFor = ({ type, funding }: Method, rate: number): number =>
  type === 'card' && funding === 'credit' ? rate : 0;

/** What that comes to for a payment, never a cent above the rate. */
export const cardFeeCents = (method: Method, cents: Cents, rate: number): Cents =>
  Math.floor((Math.max(0, cents) * rateFor(method, rate)) / 10_000);

/** "2.9%" */
export const percent = (rate: number): string => `${rate / 100}%`;

/** "2.9% on credit cards, none in Maine": what a landlord with homes in these states can ask for. */
export function cardFeeTerms(states: string[]): { allowed: boolean; text: string } {
  const byRate = Map.groupBy(new Set(states), cardFeeRate);
  const [most = RATE, ...less] = [...byRate.keys()].sort((a, b) => b - a);
  const where = (rate: number) => `in ${listText(byRate.get(rate)!.map(stateName).sort())}`;
  return most
    ? {
        allowed: true,
        text: [
          `${percent(most)} on credit cards`,
          ...less.map((rate) => `${rate ? percent(rate) : 'none'} ${where(rate)}`),
        ].join(', '),
      }
    : { allowed: false, text: `not allowed ${where(0)}` };
}
