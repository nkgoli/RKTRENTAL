import { coerceDraft } from '@/lib/lease-create/draft-model';
import { termOf } from '@/lib/lease-create/validation';
import type { LeaseTermName } from '@/lib/leases/current';
import { term } from '@/lib/leases/format';
import { graceText } from '@/lib/leases/term-fields';
import { formatUsd, toCents, type Cents } from '@/lib/ledger/core';
import { changeText } from '@/lib/ledger/steps';
import { formatDate } from '@/lib/properties/format';

/**
 * What a lease said when it was signed, where it has been changed since and the signatures were kept.
 * Whoever reads it finds the one beside the other.
 */

type Terms = {
  startDate: Date;
  endDate: Date;
  term: LeaseTermName;
  rentCents: Cents;
  dueDay: number;
  lateFeeCents: Cents;
  graceDays: number;
  depositCents: Cents;
  petDepositCents: Cents;
  occupants: string | null;
};

export type WhenSigned = Partial<
  Record<'term' | 'rent' | 'lateFee' | 'deposit' | 'occupants', string>
>;

const amount = (cents: Cents) => (cents ? formatUsd(cents) : 'none');

const factsOf = (terms: Terms): Omit<Required<WhenSigned>, 'rent'> => {
  const { startDate, endDate, graceDays, petDepositCents } = terms;
  const late = graceDays ? `after ${graceText(graceDays)}` : 'after the due day';
  return {
    term:
      terms.term === 'MONTHLY'
        ? `month to month from ${formatDate(startDate)}`
        : `${term(startDate, endDate)}${terms.term === 'FIXED' ? '' : ', then month to month'}`,
    lateFee: terms.lateFeeCents ? `${formatUsd(terms.lateFeeCents)} ${late}` : 'none',
    deposit: [
      amount(terms.depositCents),
      ...(petDepositCents ? [`${formatUsd(petDepositCents)} for pets`] : []),
    ].join(' + '),
    occupants: terms.occupants?.trim() || 'none',
  };
};

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

/** By the snapshot that was frozen when it was sent. What an older one leaves out is unknown. */
export function whenSigned(snapshot: unknown, now: Terms): WhenSigned {
  const { wizard, ...signed } = record(snapshot);
  const read = <T>(name: string, take: (text: string) => T, otherwise: T): T =>
    typeof signed[name] === 'string' ? take(signed[name]) : otherwise;
  const count = (name: string, otherwise: number) =>
    typeof signed[name] === 'number' ? signed[name] : otherwise;
  const day = (text: string) => new Date(text);
  const then: Terms = {
    startDate: read('startDate', day, now.startDate),
    endDate: read('endDate', day, now.endDate),
    term: wizard ? termOf(coerceDraft(wizard)) : now.term,
    rentCents: read('monthlyRent', toCents, now.rentCents),
    dueDay: count('rentDueDay', now.dueDay),
    lateFeeCents: read('lateFee', toCents, now.lateFeeCents),
    graceDays: count('graceDays', now.graceDays),
    depositCents: read('deposit', toCents, now.depositCents),
    petDepositCents: read('petDeposit', toCents, now.petDepositCents),
    occupants: Object.hasOwn(signed, 'occupants')
      ? read('occupants', (text) => text, '')
      : now.occupants,
  };
  const other = <T>(before: T, after: T) => (before === after ? null : before);
  const rent = changeText({
    rentCents: other(then.rentCents, now.rentCents),
    dueDay: other(then.dueDay, now.dueDay),
  });
  const today = factsOf(now);
  const others = Object.entries(factsOf(then)).filter(
    ([name, text]) => text !== today[name as keyof typeof today],
  );
  return Object.fromEntries(
    [...(rent ? [['rent', rent]] : []), ...others].map(([name, text]) => [
      name,
      `When signed: ${text}`,
    ]),
  );
}

type Amount = { toString(): string };

/** The same for a lease as it is stored, and what it asks for today. */
export const signedTerms = (
  snapshot: unknown,
  lease: Pick<Terms, 'startDate' | 'endDate' | 'term' | 'graceDays' | 'occupants'> & {
    lateFee: Amount;
    deposit: Amount;
    petDeposit: Amount;
  },
  rent: Pick<Terms, 'rentCents' | 'dueDay'>,
): WhenSigned =>
  whenSigned(snapshot, {
    ...lease,
    ...rent,
    lateFeeCents: toCents(lease.lateFee),
    depositCents: toCents(lease.deposit),
    petDepositCents: toCents(lease.petDeposit),
  });
