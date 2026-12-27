import { coerceDraft } from '@/lib/lease-create/draft-model';
import { listText, onlyOccupants } from '@/lib/lease-create/format';
import { termOf } from '@/lib/lease-create/validation';
import type { LeaseTermName } from '@/lib/leases/current';
import { term } from '@/lib/leases/format';
import { graceText } from '@/lib/leases/term-fields';
import { formatUsd, toCents, type Cents } from '@/lib/ledger/core';
import { changeText } from '@/lib/ledger/steps';
import { formatDate } from '@/lib/properties/format';
import { namesThem } from './signers';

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
  tenants: readonly { id: string; name: string }[];
};

export type WhenSigned = Partial<
  Record<
    | ('term' | 'rent' | 'lateFee' | 'deposit' | 'tenants' | 'occupants')
    /** Its tenants and its other occupants together, where those aren't the same people any more. */
    | 'people',
    string
  >
>;

const amount = (cents: Cents) => (cents ? formatUsd(cents) : 'none');

const factsOf = (
  terms: Omit<Terms, 'tenants'>,
): Omit<Required<WhenSigned>, 'rent' | 'tenants' | 'people'> => {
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

/** Everybody who lives there. Some tenants are written down among the occupants, too. */
const everyone = (tenants: readonly { name: string }[], occupants: string | null) => {
  const names = tenants.map(({ name }) => name).join(', ');
  return [names, onlyOccupants(occupants?.trim() ?? '', names)].filter(Boolean).join(', ');
};

/** The tenants who signed it, in the order it names them. */
const signersOf = (parties: unknown, order: readonly string[]) =>
  (Array.isArray(parties) ? parties : [])
    .map(record)
    .flatMap(({ role, tenantId: id, expectedName: name }) =>
      role === 'TENANT' && typeof id === 'string' && typeof name === 'string' ? { id, name } : [],
    )
    .sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));

/** By the snapshot that was frozen when it was sent. What an older one leaves out is unknown. */
export function whenSigned(snapshot: unknown, now: Terms): WhenSigned {
  const { wizard, parties, ...signed } = record(snapshot);
  const draft = wizard ? coerceDraft(wizard) : null;
  const read = <T>(name: string, take: (text: string) => T, otherwise: T): T =>
    typeof signed[name] === 'string' ? take(signed[name]) : otherwise;
  const count = (name: string, otherwise: number) =>
    typeof signed[name] === 'number' ? signed[name] : otherwise;
  const day = (text: string) => new Date(text);
  const then: Omit<Terms, 'tenants'> = {
    startDate: read('startDate', day, now.startDate),
    endDate: read('endDate', day, now.endDate),
    term: draft ? termOf(draft) : now.term,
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
  const said: [keyof WhenSigned, string][] = rent ? [['rent', rent]] : [];
  for (const [name, text] of Object.entries(factsOf(then)) as [keyof typeof today, string][])
    if (text !== today[name]) said.push([name, text]);

  const signers = signersOf(parties, [draft?.primaryTenantId ?? '', ...(draft?.tenantIds ?? [])]);
  // Somebody whose name has been put right is still the same person.
  const isThem = namesThem(
    signers.map(({ id }) => id),
    now.tenants.map(({ id }) => id),
  );
  if (signers.length && !isThem) said.push(['tenants', listText(signers.map(({ name }) => name))]);
  if (said.some(([name]) => name === 'tenants' || name === 'occupants')) {
    const before = everyone(signers, then.occupants);
    const since = everyone(now.tenants, now.occupants);
    if (onlyOccupants(before, since) || onlyOccupants(since, before))
      said.push(['people', before || 'none']);
  }
  return Object.fromEntries(said.map(([name, text]) => [name, `When signed: ${text}`]));
}

type Amount = { toString(): string };

/** The same for a lease as it is stored, and what it asks for today. */
export const signedTerms = (
  snapshot: unknown,
  lease: Pick<Terms, 'startDate' | 'endDate' | 'term' | 'graceDays' | 'occupants'> & {
    lateFee: Amount;
    deposit: Amount;
    petDeposit: Amount;
    tenants: readonly { tenantId: string; tenant: { name: string } }[];
  },
  rent: Pick<Terms, 'rentCents' | 'dueDay'>,
): WhenSigned =>
  whenSigned(snapshot, {
    ...lease,
    ...rent,
    lateFeeCents: toCents(lease.lateFee),
    depositCents: toCents(lease.deposit),
    petDepositCents: toCents(lease.petDeposit),
    tenants: lease.tenants.map(({ tenantId: id, tenant: { name } }) => ({ id, name })),
  });
