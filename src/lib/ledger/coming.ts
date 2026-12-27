import { centsToDecimal, dayOf, type ComingRent, type StoredComing } from './core';

/**
 * Rent that is still to come has no charge yet. What a manager makes of it ahead is kept on the lease,
 * by the key that its charge is going to have, and goes on that charge once it is due. `withComing` in
 * `core.ts` does that.
 */

/** What the lease keeps after a change to one of them. Nothing where that is as the lease says again. */
export function keptComing(
  stored: unknown,
  key: string,
  { cents, payBy }: ComingRent,
): StoredComing | null {
  const others = Object.entries((stored ?? {}) as StoredComing).filter(([other]) => other !== key);
  const own = {
    amount: cents === null ? null : centsToDecimal(cents),
    payBy: payBy && dayOf(payBy),
  };
  const all = own.amount || own.payBy ? [...others, [key, own] as const] : others;
  return all.length ? Object.fromEntries(all) : null;
}
